import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import type { Course, CourseException, Semester, Task, TaskQuadrant, TaskScene } from '../../../types';
import type { CalendarLayerKey } from './WeekView';
import { layerOfTask, SCENE_COLOR } from './calendarLayers';
import { resolveLogicalDate } from '../../../utils/logicalDate';
import {
  findFirstAvailableSlot,
  isOvernightTimeRange,
  parseTimeToMinutes,
  resolveActiveCourseSessionsForWeek,
  resolveTaskIntervalsOnDate,
} from '../utils';
import {
  DSGhostButton,
  DSWeeklySummaryCard,
  DSTimeDivider,
  FigmaIcon,
} from '../../../components/design-system';

const LAYER_META: Record<CalendarLayerKey, { label: string; color: string }> = {
  courses: { label: '大学课程', color: '#1688be' },
  study: { label: '学习', color: '#2a8851' },
  work: { label: '工作', color: '#1688be' },
  life: { label: '生活', color: '#5e6c7d' },
};

export type CalendarInspectorSelection = {
  type: 'summary' | 'course' | 'task';
  id?: string;
  scheduleId?: string;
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
  dayStartHour?: number;
  courses: Course[];
  weekTasks: Task[];
  allTasks: Task[];
  courseExceptions: CourseException[];
  layers: Record<CalendarLayerKey, boolean>;
  selected: CalendarInspectorSelection;
  onClose: () => void;
  onSelect: (selection: CalendarInspectorSelection) => void;
  onCourseEdit: (course: Course) => void;
  onCourseDetail: (course: Course) => void;
  onCourseUpdate: (course: Course) => void;
  onToggleCourseSkip: (course: Course, date: string, skipped: boolean, exception?: CourseException) => void;
  onStartFocusCourse: (course: Course) => void;
  onTaskEdit: (task: Task) => void;
  onTaskOpen: (task: Task) => void;
  onTaskCheck: (taskId: string, checked: boolean) => void;
  onTaskRename: (task: Task, title: string) => void;
  onTaskSceneChange: (task: Task, scene: TaskScene) => void;
  onTaskUnslot: (task: Task) => void;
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
  dayStartHour,
  courses,
  weekTasks,
  allTasks,
  courseExceptions,
  layers,
  selected,
  onClose,
  onSelect,
  onCourseEdit,
  onCourseDetail,
  onCourseUpdate,
  onToggleCourseSkip,
  onStartFocusCourse,
  onTaskEdit,
  onTaskOpen,
  onTaskCheck,
  onTaskRename,
  onTaskSceneChange,
  onTaskUnslot,
  onStartFocus,
  onQuickSchedule,
  onOpenWeeklyReview,
  onOpenAIAssistant,
}) => {
  const [courseNote, setCourseNote] = useState('');
  const [linkedTaskId, setLinkedTaskId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const activeSemester = currentSemester && !currentSemester.deletedAt ? currentSemester : undefined;
  const logicalToday = resolveLogicalDate(undefined, dayStartHour);
  const course = selected.type === 'course'
    ? courses.find((item) => item.id === selected.id) ?? null
    : null;
  const task = selected.type === 'task'
    ? (weekTasks.find((item) => item.id === selected.id && !item.deletedAt)
      ?? allTasks.find((item) => item.id === selected.id && !item.deletedAt)
      ?? null)
    : null;

  const visibleTasks = useMemo(() => weekTasks.filter((item) => (
    !item.deletedAt && layers[layerOfTask(item)]
  )), [weekTasks, layers]);
  const timedTasks = useMemo(() => visibleTasks.filter((item) => Boolean(item.startTime)), [visibleTasks]);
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
    return Array.from(byId.values());
  }, [allTasks, weekTasks]);
  const visibleScheduleTimedTasks = useMemo(
    () => allScheduleTasks.filter((item) => Boolean(item.startTime) && layers[layerOfTask(item)]),
    [allScheduleTasks, layers],
  );
  const courseSlots = useMemo(() => (
    layers.courses
      ? resolveActiveCourseSessionsForWeek(courses, weekDays, weekNum, courseExceptions, activeSemester)
      : []
  ), [courses, weekDays, weekNum, courseExceptions, layers.courses, activeSemester]);

  const summary = useMemo(() => {
    const mixMinutes: Record<CalendarLayerKey, number> = {
      courses: 0,
      study: 0,
      work: 0,
      life: 0,
    };
    const loads = weekDays.map((day) => {
      const dateStr = day.format('YYYY-MM-DD');
      const prevDateStr = day.subtract(1, 'day').format('YYYY-MM-DD');
      let minutes = 0;
      courseSlots.forEach((session) => {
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
          minutes += delta;
          mixMinutes[layerKey] += delta;
        });
      });
      return { dateStr, minutes };
    });
    const totalMins = loads.reduce((sum, item) => sum + item.minutes, 0);
    const completed = timedTasks.filter((item) => item.status === 'completed').length;
    const peak = Math.max(60, ...loads.map((item) => item.minutes));
    const peakValue = Math.max(...loads.map((item) => item.minutes));
    const peakIndex = loads.findIndex((item) => item.minutes === peakValue);
    const mix = (Object.keys(LAYER_META) as CalendarLayerKey[]).map((key) => ({
      ...LAYER_META[key],
      minutes: mixMinutes[key],
    }));
    return {
      loads,
      totalMins,
      completed,
      total: timedTasks.length,
      peak,
      peakIndex,
      peakValue,
      mix,
      averageHours: totalMins / 7 / 60,
    };
  }, [weekDays, courseSlots, visibleScheduleTimedTasks, timedTasks]);

  const inspectorColor = course?.color
    || (task ? (task.color || SCENE_COLOR[task.scene || ''] || '#2a8851') : undefined);

  const activeSchedule = useMemo(() => (
    course
      ? course.schedule.find((schedule) => schedule.id === selected.scheduleId) ?? course.schedule[0]
      : undefined
  ), [course, selected.scheduleId]);
  const scheduleDate = useMemo(() => {
    if (!activeSchedule) return undefined;
    const isoDay = activeSchedule.dayOfWeek;
    return weekDays.find((day) => ((day.day() + 6) % 7) + 1 === isoDay);
  }, [activeSchedule, weekDays]);
  const skipException = useMemo(() => {
    if (!course || !scheduleDate) return undefined;
    const dateStr = scheduleDate.format('YYYY-MM-DD');
    return courseExceptions.find((exception) => (
      exception.courseId === course.id
      && exception.originalDate === dateStr
      && exception.type === 'cancel'
      && !exception.deletedAt
    ));
  }, [course, courseExceptions, scheduleDate]);
  const linkedTasks = useMemo(() => (
    (course?.linkedTaskIds ?? [])
      .map((taskId) => allTasks.find((item) => item.id === taskId && !item.deletedAt))
      .filter((item): item is Task => Boolean(item))
  ), [allTasks, course?.linkedTaskIds]);
  const availableLinkTasks = useMemo(() => (
    allTasks.filter((item) => (
      !item.deletedAt
      && !(course?.linkedTaskIds ?? []).includes(item.id)
      && item.status !== 'completed'
    )).slice(0, 80)
  ), [allTasks, course?.linkedTaskIds]);

  const quickSlot = useMemo(() => {
    if (!task || task.startTime) return null;
    const targetDate = weekDays.some((day) => day.isSame(logicalToday, 'day')) ? logicalToday : weekDays[0];
    const dateStr = targetDate.format('YYYY-MM-DD');
    const duration = Math.max(15, Math.min(180, Math.round(task.estimatedTime || 45)));
    const activeSessions = resolveActiveCourseSessionsForWeek(
      courses,
      weekDays,
      weekNum,
      courseExceptions,
      activeSemester,
    );
    return findFirstAvailableSlot({
      dateStr,
      durationMinutes: duration,
      startHour,
      endHour,
      courseSessions: activeSessions,
      tasks: allScheduleTasks,
    });
  }, [activeSemester, allScheduleTasks, courseExceptions, courses, endHour, logicalToday, startHour, task, weekDays, weekNum]);

  useEffect(() => {
    setCourseNote(course?.note ?? '');
    setLinkedTaskId('');
  }, [course?.id, course?.note]);

  useEffect(() => {
    setTaskTitle(task?.title ?? '');
  }, [task?.id, task?.title]);

  const renderSummary = () => (
    <>
      <div className="cal-insp-eyebrow">
        {weekDays[0].format('M/D')} – {weekDays[6].format('M/D')} 排期汇总
      </div>
      <div className="cal-ov-stats">
        <div className="cal-ov-stat"><strong>{courseSlots.length}</strong><span>本周课节</span></div>
        <div className="cal-ov-stat"><strong>{summary.completed}/{summary.total}</strong><span>日程完成</span></div>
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
    const scheduleLabel = schedule
      ? `每${WEEKDAY_LABELS[((schedule.dayOfWeek % 7) + 7) % 7]} · ${schedule.startTime} – ${schedule.endTime} · 第 ${schedule.startWeek}–${schedule.endWeek} 周`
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
          <div className="cal-prop"><span className="cal-prop__label">地点</span><span className="cal-prop__value">{schedule?.location || course.defaultLocation || '未填写'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">教师</span><span className="cal-prop__value">{course.teacher || '未填写'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">全部时段</span><span className="cal-prop__value">{course.schedule.map((item) => `${WEEKDAY_LABELS[((item.dayOfWeek % 7) + 7) % 7]} ${item.startTime}`).join(' / ') || '未填写'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">第 {weekNum} 周</span><span className={`cal-prop__value${skipException ? ' is-muted' : ''}`}>{skipException ? '已调休' : '正常行课'}</span></div>
        </div>
        <div className="cal-insp-field">
          <span className="cal-insp-eyebrow">课程备注</span>
          <textarea
            value={courseNote}
            onChange={(event) => setCourseNote(event.target.value)}
            placeholder="记录课堂重点或作业要求"
          />
        </div>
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
                  onClick={() => onCourseUpdate({
                    ...course,
                    linkedTaskIds: (course.linkedTaskIds ?? []).filter((id) => id !== item.id),
                  })}
                >
                  移除
                </button>
              </div>
            )) : <span className="cal-insp-sub">暂无关联任务</span>}
          </div>
          {(course.linkedTaskIds?.length ?? 0) < 3 ? (
            <div className="cal-course-task-add">
              <select
                aria-label="选择要关联的任务"
                value={linkedTaskId}
                onChange={(event) => setLinkedTaskId(event.target.value)}
              >
                <option value="">选择本周任务</option>
                {availableLinkTasks.map((item) => (
                  <option key={item.id} value={item.id}>{item.title}</option>
                ))}
              </select>
              <button
                type="button"
                className="cal-mini-btn"
                disabled={!linkedTaskId}
                onClick={() => {
                  if (!linkedTaskId) return;
                  onCourseUpdate({
                    ...course,
                    linkedTaskIds: [...(course.linkedTaskIds ?? []), linkedTaskId].slice(0, 3),
                  });
                  setLinkedTaskId('');
                }}
              >
                添加
              </button>
            </div>
          ) : null}
        </div>
        <div className="cal-insp-actions">
          <button type="button" className="cal-mini-btn cal-mini-btn--primary" onClick={() => onCourseUpdate({ ...course, note: courseNote.trim() })}>保存备注</button>
          <button type="button" className="cal-mini-btn" onClick={() => onCourseEdit(course)}>编辑课程</button>
          <button
            type="button"
            className="cal-mini-btn"
            onClick={() => {
              if (!scheduleDate) return;
              onToggleCourseSkip(course, scheduleDate.format('YYYY-MM-DD'), Boolean(skipException), skipException);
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
    const dateStr = task.startDate || task.planDate;
    const sceneChips: Array<{ key: TaskScene; label: string }> = [
      { key: 'study', label: '学习' },
      { key: 'internship', label: '工作' },
      { key: 'life', label: '生活' },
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
              const nextTitle = taskTitle.trim();
              if (nextTitle && nextTitle !== task.title) onTaskRename(task, nextTitle);
              else setTaskTitle(task.title);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
              if (event.key === 'Escape') {
                event.stopPropagation();
                setTaskTitle(task.title);
                event.currentTarget.blur();
              }
            }}
          />
          <div className="cal-insp-sub">
            <span>{sceneLabel(task)}</span>
            <span aria-hidden="true">·</span>
            {isBacklog ? (
              <span>{`预计 ${task.estimatedTime || 30} 分钟`}</span>
            ) : (
              <>
                <span data-testid="cal-insp-task-date">{dateStr || '未排期'}</span>
                {task.startTime && task.endTime ? (
                  <DSTimeDivider
                    size={12}
                    start={task.startTime}
                    end={task.endTime}
                    data-testid="cal-insp-task-time"
                  />
                ) : (
                  <span>{task.startTime || ''}</span>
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
                  className={`cal-scene-chip${task.scene === chip.key ? ' is-on' : ''}`}
                  style={{ '--chip-color': SCENE_COLOR[chip.key] } as React.CSSProperties}
                  onClick={() => onTaskSceneChange(task, chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            </span>
          </div>
          <div className="cal-prop"><span className="cal-prop__label">预计</span><span className="cal-prop__value">{task.estimatedTime || 30} 分钟</span></div>
          <div className="cal-prop"><span className="cal-prop__label">已投入</span><span className={`cal-prop__value${task.timeSpent ? '' : ' is-muted'}`}>{task.timeSpent || 0} 分钟</span></div>
          <div className="cal-prop"><span className="cal-prop__label">优先级</span><span className="cal-prop__value">{QUADRANT_LABELS[task.quadrant ?? 'q3']}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">日期</span><span className="cal-prop__value">{dateStr || '未排期'}</span></div>
          <div className="cal-prop"><span className="cal-prop__label">状态</span><span className="cal-prop__value">{task.status === 'completed' ? '已完成' : '待完成'}</span></div>
        </div>
        <div className="cal-insp-actions">
          {isBacklog ? (
            quickSlot ? (
              <button type="button" className="cal-mini-btn cal-mini-btn--primary" onClick={() => onQuickSchedule(task)}>
                排入 {quickSlot.date.slice(5).replace('-', '/')} {quickSlot.start}–{quickSlot.end}
              </button>
            ) : (
              <button type="button" className="cal-mini-btn" onClick={() => onQuickSchedule(task)}>
                今日已排满
              </button>
            )
          ) : (
            <button type="button" className="cal-mini-btn cal-mini-btn--primary" onClick={() => onTaskEdit(task)}>编辑任务</button>
          )}
          <button type="button" className="cal-mini-btn" onClick={() => onTaskCheck(task.id, task.status !== 'completed')}>
            {task.status === 'completed' ? '标为未完成' : '标记完成'}
          </button>
          {!isBacklog ? (
            <button type="button" className="cal-mini-btn" onClick={() => onTaskUnslot(task)}>移回待排</button>
          ) : null}
          {isBacklog ? <button type="button" className="cal-mini-btn" onClick={() => onTaskEdit(task)}>编辑任务</button> : null}
          <button type="button" className="cal-mini-btn" onClick={() => onTaskOpen(task)}>完整详情</button>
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
          {selected.type === 'course'
            ? '课程详情'
            : selected.type === 'task'
              ? (task?.startTime ? '已排时段' : '待排任务')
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
