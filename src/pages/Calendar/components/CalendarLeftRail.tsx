import React, { useEffect, useMemo } from 'react';
import dayjs from 'dayjs';
import type { Course, CourseException, Semester, Task, TaskOccurrenceRecord } from '../../../types';
import { type CalendarLayerKey, CAL_LAYERS, sceneColor, layerOfTask } from './calendarLayers';
import {
  DEFAULT_CALENDAR_TASK_MINUTES,
  getSemesterWeek,
  isOvernightTimeRange,
  parseTimeToMinutes,
  resolveActiveCourseSessionsForWeek,
} from '../utils';
import { resolveSemesterForWeek } from '../../../shared/courseVisibility';
import { clearActiveTaskDragPayload, setActiveTaskDragPayload } from '../utils/taskDragState';
import { resolveTasksForDateRange } from '../../../services/recurringTasks';
import { resolveLogicalDate } from '../../../utils/logicalDate';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { FigmaIcon } from '../../../components/design-system';

type CalendarLeftRailProps = {
  open: boolean;
  month: dayjs.Dayjs;
  startOfWeek: 0 | 1;
  dayStartHour?: number;
  logicalToday?: dayjs.Dayjs;
  weekNum: number;
  weekDays: dayjs.Dayjs[];
  courses: Course[];
  weekTasks: Task[];
  backlogTasks: Task[];
  allTasks?: Task[];
  taskOccurrences?: TaskOccurrenceRecord[];
  currentSemester?: Semester;
  semesters?: Semester[];
  courseExceptions?: CourseException[];
  layers: Record<CalendarLayerKey, boolean>;
  quickSchedulingTaskId?: string | null;
  quickSchedulingIds?: Set<string>;
  onMonthChange: (month: dayjs.Dayjs) => void;
  onSelectDate: (date: string) => void;
  onToggleLayer: (layer: CalendarLayerKey) => void;
  onResetLayers: () => void;
  onBacklogClick: (task: Task) => void;
  onQuickSchedule: (task: Task) => void;
  onCreateBacklogTask: () => void;
};

const buildMiniRows = (month: dayjs.Dayjs, startOfWeek: 0 | 1) => {
  const firstOfMonth = month.startOf('month');
  const offset = (firstOfMonth.day() - startOfWeek + 7) % 7;
  const startDate = firstOfMonth.subtract(offset, 'day');
  return Array.from({ length: 6 }, (_, weekIndex) => (
    Array.from({ length: 7 }, (_, dayIndex) => startDate.add((weekIndex * 7) + dayIndex, 'day'))
  ));
};

const CalendarLeftRail: React.FC<CalendarLeftRailProps> = ({
  open,
  month,
  startOfWeek,
  dayStartHour,
  logicalToday: logicalTodayProp,
  weekNum,
  weekDays,
  courses,
  weekTasks,
  backlogTasks,
  allTasks,
  taskOccurrences = [],
  currentSemester,
  semesters,
  courseExceptions = [],
  layers,
  quickSchedulingTaskId,
  quickSchedulingIds,
  onMonthChange,
  onSelectDate,
  onToggleLayer,
  onResetLayers,
  onBacklogClick,
  onQuickSchedule,
  onCreateBacklogTask,
}) => {
  const backlogScrollbar = useTransientScrollbar();

  useEffect(() => {
    const clearBodyDragging = () => {
      clearActiveTaskDragPayload();
      document.body.classList.remove('is-cal-dragging');
      document.querySelectorAll('.cal-backlog-card.is-dragging').forEach((el) => {
        el.classList.remove('is-dragging');
      });
    };
    window.addEventListener('dragend', clearBodyDragging);
    window.addEventListener('drop', clearBodyDragging);
    return () => {
      window.removeEventListener('dragend', clearBodyDragging);
      window.removeEventListener('drop', clearBodyDragging);
      clearBodyDragging();
    };
  }, []);
  const rows = useMemo(() => buildMiniRows(month, startOfWeek), [month, startOfWeek]);
  const activeDates = useMemo(() => new Set(weekDays.map((day) => day.format('YYYY-MM-DD'))), [weekDays]);
  const today = logicalTodayProp ?? resolveLogicalDate(undefined, dayStartHour);
  const activeSemester = currentSemester && !currentSemester.deletedAt ? currentSemester : undefined;
  const unslotted = useMemo(() => backlogTasks.filter((task) => (
    task.status !== 'completed'
    && !task.startTime
    && task.dateMode !== 'recurring'
    && task.dateMode !== 'progress'
  )), [backlogTasks]);
  const miniTasks = useMemo(() => {
    if (!allTasks) return weekTasks;
    const startStr = rows[0]?.[0]?.format('YYYY-MM-DD');
    const endStr = rows[5]?.[6]?.format('YYYY-MM-DD');
    if (!startStr || !endStr) return weekTasks;
    const base = allTasks.filter((task) => !task.deletedAt && task.dateMode !== 'recurring');
    const recurring = resolveTasksForDateRange({ tasks: allTasks, taskOccurrences }, { startDate: startStr, endDate: endStr, startOfWeek });
    return [...base, ...recurring];
  }, [allTasks, rows, startOfWeek, taskOccurrences, weekTasks]);

  const activeCourseSessions = useMemo(() => {
    const currentSessions = resolveActiveCourseSessionsForWeek(
      courses,
      weekDays,
      weekNum,
      courseExceptions,
      activeSemester,
      semesters,
      startOfWeek,
    );
    const prevDateObj = weekDays[0]?.subtract(1, 'day');
    if (!prevDateObj) {
      return currentSessions;
    }
    const prevSemester = semesters
      ? resolveSemesterForWeek(semesters, prevDateObj.format('YYYY-MM-DD'), startOfWeek)
      : activeSemester;
    const prevWeekNum = getSemesterWeek(prevDateObj, prevSemester, startOfWeek);
    const prevOvernightSessions = resolveActiveCourseSessionsForWeek(
      courses,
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
    return [...prevOvernightSessions, ...currentSessions];
  }, [courses, weekDays, weekNum, courseExceptions, activeSemester, semesters, startOfWeek]);

  const miniCourseDates = useMemo(() => {
    const dates = new Set<string>();
    rows.forEach((row) => {
      const rowStartStr = row[0]?.format('YYYY-MM-DD');
      const rowSemester = semesters && rowStartStr
        ? resolveSemesterForWeek(semesters, rowStartStr, startOfWeek)
        : activeSemester;
      const rowWeekNum = rowSemester ? getSemesterWeek(row[0], rowSemester, startOfWeek) : 0;
      resolveActiveCourseSessionsForWeek(
        courses,
        row,
        rowWeekNum,
        courseExceptions,
        rowSemester,
        semesters,
        startOfWeek,
      ).forEach((session) => {
        dates.add(session.dateStr);
      });
    });
    return dates;
  }, [activeSemester, courseExceptions, courses, rows, semesters, startOfWeek]);

  const layerCounts = useMemo(() => {
    const counts: Record<CalendarLayerKey, number> = {
      courses: activeCourseSessions.length,
      study: 0,
      work: 0,
      life: 0,
    };
    weekTasks.forEach((task) => {
      counts[layerOfTask(task)] += 1;
    });
    return counts;
  }, [activeCourseSessions.length, weekTasks]);
  const allLayersChecked = (Object.keys(layers) as CalendarLayerKey[]).every((key) => layers[key]);
  const visibleCourseCount = layers.courses ? layerCounts.courses : 0;
  const visibleWeekTasks = useMemo(
    () => weekTasks.filter((task) => layers[layerOfTask(task)]),
    [layers, weekTasks],
  );
  const weekEventCount = visibleWeekTasks.length;
  const completedCount = visibleWeekTasks.filter((task) => task.status === 'completed').length;
  const pendingCount = unslotted.length;

  return (
    <aside className="cal-left-rail" id="cal-left-rail" aria-label="日期、图层与待排任务" hidden={!open}>
      <section className="cal-rail-section cal-rail-section--mini" aria-label="迷你月历">
        <div className="cal-mini-head">
          <span className="cal-mini-title" id="cal-mini-title">{month.format('YYYY 年 M 月')}</span>
          <div className="cal-mini-nav">
            <button type="button" id="cal-mini-prev" aria-label="上个月" title="上个月" onClick={() => onMonthChange(month.subtract(1, 'month'))}>
              <FigmaIcon name="chevron-left" size={14} className="i" />
            </button>
            <button type="button" id="cal-mini-next" aria-label="下个月" title="下个月" onClick={() => onMonthChange(month.add(1, 'month'))}>
              <FigmaIcon name="chevron-right" size={14} className="i" />
            </button>
          </div>
        </div>
        <div className="cal-mini-dows" aria-hidden="true">
          {(startOfWeek === 1 ? ['一', '二', '三', '四', '五', '六', '日'] : ['日', '一', '二', '三', '四', '五', '六']).map((label) => <span key={label}>{label}</span>)}
        </div>
        <div className="cal-mini-grid" id="cal-mini-grid" data-testid="calendar-mini-calendar">
          {rows.map((row, rowIndex) => {
            const isActiveWeek = row.some((day) => activeDates.has(day.format('YYYY-MM-DD')));
            return (
              <div key={rowIndex} className={`cal-mini-week${isActiveWeek ? ' is-active-week' : ''}`}>
                {row.map((day) => {
                  const dateStr = day.format('YYYY-MM-DD');
                  const hasTask = miniTasks.some((task) => {
                    if (task.dateMode === 'range' && task.startDate && task.endDate) {
                      return dateStr >= task.startDate && dateStr <= task.endDate;
                    }
                    return (task.startDate || task.planDate) === dateStr;
                  });
                  const hasCourse = miniCourseDates.has(dateStr);
                  const isToday = day.isSame(today, 'day');
                  return (
                    <button
                      key={dateStr}
                      type="button"
                      className={[
                        'cal-mini-day',
                        day.month() !== month.month() ? 'is-out' : '',
                        isToday ? 'is-today' : '',
                        hasTask || hasCourse ? 'is-has-item' : '',
                      ].filter(Boolean).join(' ')}
                      aria-label={`${day.year()}年${day.month() + 1}月${day.date()}日`}
                      aria-current={isToday ? 'date' : undefined}
                      data-testid={`calendar-mini-day-${dateStr}`}
                      onClick={() => onSelectDate(dateStr)}
                    >
                      {day.date()}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>

      <section className="cal-rail-section cal-rail-section--layers" aria-label="日历图层">
        <div className="cal-rail-heading">
          <span>日历图层</span>
          <button type="button" className="cal-rail-reset" id="cal-layer-reset" onClick={onResetLayers}>{allLayersChecked ? '全选' : '恢复全选'}</button>
        </div>
        <div className="cal-layers" id="cal-layer-list">
          {CAL_LAYERS.map((layer) => (
            <label key={layer.key} className="cal-layer" style={{ '--layer-color': layer.color } as React.CSSProperties}>
              <input
                type="checkbox"
                checked={layers[layer.key]}
                aria-label={`${layer.name}图层`}
                onChange={() => onToggleLayer(layer.key)}
              />
              <span className="cal-layer__name">{layer.name}</span>
              <span className="cal-layer__count">{layerCounts[layer.key]}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="cal-rail-section cal-rail-section--backlog" aria-label="待排任务">
        <div className="cal-rail-heading">
          <span>待排任务</span>
          <button
            type="button"
            className="cal-rail-reset"
            aria-label="新建待排任务"
            onClick={onCreateBacklogTask}
          >
            + 新建
          </button>
        </div>
        <div className={`cal-backlog-list scroll-hint-y ${backlogScrollbar.scrollbarClassName}`} id="cal-unslotted-list" onScroll={backlogScrollbar.handleScroll}>
          {unslotted.length === 0 ? (
            <p className="cal-backlog-empty">暂无待排任务</p>
          ) : unslotted.map((task) => (
            <div
              key={task.id}
              className={`cal-backlog-card${quickSchedulingTaskId === task.id ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              draggable
              aria-label={`${task.title}，可拖入时间轴排期`}
              style={{ '--ev-color': sceneColor(task) } as React.CSSProperties}
              onClick={() => onBacklogClick(task)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onBacklogClick(task);
                }
              }}
              onDragStart={(event) => {
                const payload = {
                  taskId: task.id,
                  duration: clampNumber(Math.round(task.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES), 15, 180),
                  title: task.title,
                };
                setActiveTaskDragPayload(payload);
                event.dataTransfer.effectAllowed = 'copy';
                event.dataTransfer.setData('application/x-lifemanager-task', JSON.stringify(payload));
                event.dataTransfer.setData('text/plain', task.id);
                event.currentTarget.classList.add('is-dragging');
                document.body.classList.add('is-cal-dragging');
              }}
              onDragEnd={(event) => {
                clearActiveTaskDragPayload();
                event.currentTarget.classList.remove('is-dragging');
                document.body.classList.remove('is-cal-dragging');
              }}
            >
              <span className="cal-backlog-card__dot" aria-hidden="true" />
              <span className="cal-backlog-card__body">
                <span className="cal-backlog-card__title">{task.title}</span>
                <span className="cal-backlog-card__meta">
                  {sceneLabel(task.scene)} · {task.estimatedTime || DEFAULT_CALENDAR_TASK_MINUTES} 分钟
                  {task.planDate || task.startDate ? ` · ${(task.planDate || task.startDate || '').slice(5).replace('-', '/')}` : ''}
                </span>
              </span>
              <button
                type="button"
                className="cal-backlog-card__quick"
                aria-label="快捷排入空档"
                title="快捷排入空档"
                disabled={Boolean(quickSchedulingIds?.has(task.id))}
                onClick={(event) => {
                  event.stopPropagation();
                  if (quickSchedulingIds?.has(task.id)) return;
                  onQuickSchedule(task);
                }}
              >
                <FigmaIcon name="calendar" size={14} className="i" />
              </button>
            </div>
          ))}
        </div>
      </section>

      <div className="cal-rail-foot" id="cal-rail-foot">
        <span><strong>{visibleCourseCount}</strong> 节课</span>
        <span><strong>{completedCount}/{weekEventCount}</strong> 完成</span>
        <span><strong>{pendingCount}</strong> 待排</span>
      </div>
    </aside>
  );
};

const clampNumber = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const sceneLabel = (scene?: Task['scene']): string => {
  if (scene === 'study') return '学习';
  if (scene === 'internship') return '实习';
  if (scene === 'club') return '社团';
  if (scene === 'self_growth') return '自我成长';
  if (scene === 'finance') return '财务';
  return '生活';
};

export default CalendarLeftRail;
