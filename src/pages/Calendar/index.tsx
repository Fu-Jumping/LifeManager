// src/pages/Calendar/index.tsx
import React, { Suspense, lazy, useState, useEffect, useMemo, useRef } from 'react';
import { App, Button, Space, List } from 'antd';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isoWeek from 'dayjs/plugin/isoWeek';
import advancedFormat from 'dayjs/plugin/advancedFormat';

import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { saveTask, setTaskCompleted } from '../../commands/tasks';
import {
  saveCourse,
  saveCourseException,
  softDeleteCourseException,
} from '../../commands/calendar';
import { isProjectTask } from '../../services/projectRules';
import type { DBData, Task, TaskStatus, Course, CourseSchedule, CourseException } from '../../types';
import { resolveRecurringOccurrenceTask, resolveTasksForDateRange } from '../../services/recurringTasks';
import WeekView, { type CalendarLayerKey } from './components/WeekView';
import CalendarLeftRail from './components/CalendarLeftRail';
import { layerOfTask } from './components/calendarLayers';
import CalendarInspector, {
  type CalendarInspectorSelection,
} from './components/CalendarInspector';
import {
  getSemesterWeek,
  getWeekRange,
  resolveActiveCourseSessionsForWeek,
} from './utils';
import PageLoadingState from '../../components/PageLoadingState';
import { PaperModal } from '../../components/paper';
import { formatMonthDay } from '../../utils/dateFormatting';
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
const SemesterConfigModal = lazy(() => import('./components/SemesterConfigModal'));

const LAYER_STORAGE_KEY = 'calendarLayerVisibility';

interface CalendarPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantCalendarSourceState | null;
  onRestoreStateApplied?: () => void;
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

const parseMinutes = (value?: string): number => {
  if (!value) return 0;
  const [hour, minute] = value.split(':').map(Number);
  return (hour * 60) + minute;
};

const formatMinutes = (value: number): string => {
  const safe = Math.max(0, Math.min((23 * 60) + 59, Math.round(value)));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

const clampNumber = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const CalendarPage: React.FC<CalendarPageProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const [currentDate, setCurrentDate] = useState(() => dayjs(restoreState?.viewedDate));
  const [weeklyReviewDate, setWeeklyReviewDate] = useState(() => dayjs(restoreState?.viewedDate));
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(false);
  const [selection, setSelection] = useState<CalendarInspectorSelection>({ type: 'summary' });
  const [miniMonth, setMiniMonth] = useState(() => dayjs(restoreState?.viewedDate).startOf('month'));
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
  const [isCourseEditModalVisible, setIsCourseEditModalVisible] = useState(false);
  const [isCourseListModalVisible, setIsCourseListModalVisible] = useState(false);
  const [isCourseDetailModalVisible, setIsCourseDetailModalVisible] = useState(false);

  const [isWeeklyReviewModalVisible, setIsWeeklyReviewModalVisible] = useState(false);
  const [isReflectionLauncherVisible, setIsReflectionLauncherVisible] = useState(false);
  const [isSemesterConfigModalVisible, setIsSemesterConfigModalVisible] = useState(false);
  const [isNarrowStage, setIsNarrowStage] = useState(false);

  const { message } = App.useApp();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const wasNarrowRef = useRef<boolean | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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
    if (!restoreState?.viewedDate) return;
    const restoredDate = dayjs(restoreState.viewedDate);
    setCurrentDate(restoredDate);
    setWeeklyReviewDate(restoredDate);
    setMiniMonth(getWeekRange(restoredDate, data?.settings?.schedule.startOfWeek ?? 1).start.startOf('month'));
    onRestoreStateApplied?.();
  }, [data?.settings?.schedule.startOfWeek, onRestoreStateApplied, restoreState]);

  useEffect(() => {
    localStorage.setItem(LAYER_STORAGE_KEY, JSON.stringify(layers));
  }, [layers]);

  const fetchData = async () => {
    try {
      if (!data) setLoading(true);
      const dbData = await getDB();
      setData(dbData);
    } catch (error) {
      console.error(error);
      message.error('Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'settings' && detail.value) {
        setData((prev) => (prev ? { ...prev, settings: detail.value as DBData['settings'] } : prev));
      }
      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, tasks: detail.value as Task[] } : prev));
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, taskOccurrences: detail.value as NonNullable<DBData['taskOccurrences']> } : prev));
      }
      if (detail.key === 'courses' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, courses: detail.value as Course[] } : prev));
      }
      if (detail.key === 'courseExceptions' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, courseExceptions: detail.value as CourseException[] } : prev));
      }
      if (detail.key === 'semesters' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, semesters: detail.value as DBData['semesters'] } : prev));
      }
      if (detail.key === 'weeklyReviews' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, weeklyReviews: detail.value as DBData['weeklyReviews'] } : prev));
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const syncNarrow = (width: number) => {
      if (width <= 0) return;
      const narrow = width < 980;
      setIsNarrowStage(narrow);
      if (narrow && wasNarrowRef.current !== true) {
        setLeftOpen(false);
      }
      wasNarrowRef.current = narrow;
    };
    syncNarrow(shell.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width ?? shell.clientWidth;
      syncNarrow(width);
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, [loading]);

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
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (rightOpen) {
        setRightOpen(false);
        return;
      }
      if (isNarrowStage && leftOpen) {
        setLeftOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [hasOpenModal, isNarrowStage, leftOpen, rightOpen]);

  const weekStartDay = (data?.settings?.schedule.startOfWeek ?? 1) as 0 | 1;
  const weekRange = useMemo(() => getWeekRange(currentDate, weekStartDay), [currentDate, weekStartDay]);
  const weekStart = weekRange.start;
  const weekEnd = weekRange.end;
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => weekStart.add(index, 'day')), [weekStart]);
  const currentSemester = data?.semesters.find((semester) => semester.isCurrent) || data?.semesters[0];
  const weekNum = getSemesterWeek(weekStart, currentSemester, weekStartDay);
  const semesterWeeks = currentSemester?.totalWeeks || 20;
  const inSemester = weekNum >= 1 && weekNum <= semesterWeeks;

  const setMiniMonthForDate = (date: dayjs.Dayjs) => {
    setMiniMonth(getWeekRange(date, weekStartDay).start.startOf('month'));
  };

  const goPrevWeek = () => {
    const next = currentDate.subtract(1, 'week');
    setCurrentDate(next);
    setMiniMonthForDate(next);
  };
  const goNextWeek = () => {
    const next = currentDate.add(1, 'week');
    setCurrentDate(next);
    setMiniMonthForDate(next);
  };
  const goToday = () => {
    setCurrentDate(dayjs());
    setMiniMonthForDate(dayjs());
  };

  const handleSelectDate = (date: string) => {
    const next = dayjs(date);
    setCurrentDate(next);
    setMiniMonthForDate(next);
  };

  const handleLayerToggle = (layer: CalendarLayerKey) => {
    setLayers((previous) => ({ ...previous, [layer]: !previous[layer] }));
  };

  const resolveCalendarTask = (taskId: string): Task | undefined => {
    if (!data) return undefined;
    if (taskId.includes(':')) {
      const [baseTaskId, occurrenceDate] = taskId.split(':');
      if (!baseTaskId || !occurrenceDate) return undefined;
      return resolveRecurringOccurrenceTask(data, baseTaskId, occurrenceDate);
    }
    return data.tasks.find((task) => task.id === taskId);
  };

  const handleTaskCheck = async (taskId: string, checked: boolean) => {
    if (!data) return;
    const newTasks = data.tasks.map((task) => (
      task.id === taskId
        ? { ...task, status: (checked ? 'completed' : 'todo') as TaskStatus, updatedAt: new Date().toISOString() }
        : task
    ));
    setData({ ...data, tasks: newTasks });
    await setTaskCompleted(taskId, checked);
  };

  const handleStartFocus = (task: Task) => {
    const today = dayjs().startOf('day');
    const taskDate = dayjs(task.startDate || task.planDate);
    if (taskDate.isBefore(today)) {
      message.warning('无法对今日之前的任务进行计时，请先将任务移至今天或以后');
      return;
    }
    if (localStorage.getItem('focus_active') === '1') {
      message.warning('请先结束当前专注');
      return;
    }
    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
  };

  const handleTaskMove = async (taskId: string, date: string, startTime: string, endTime: string) => {
    const task = resolveCalendarTask(taskId);
    if (!task) return;
    await saveTask({
      ...task,
      startDate: date,
      planDate: date,
      dateMode: 'single',
      startTime,
      endTime,
      updatedAt: new Date().toISOString(),
    });
    showToast('任务已移动');
  };

  const handleTaskDrop = async (taskId: string, date: string, time?: string) => {
    const task = resolveCalendarTask(taskId);
    if (!task) return;
    const updatedTask: Task = {
      ...task,
      startDate: date,
      planDate: date,
      dateMode: 'single',
      updatedAt: new Date().toISOString(),
    };
    if (time) {
      const durationMin = (task.startTime && task.endTime)
        ? Math.max(1, parseMinutes(task.endTime) - parseMinutes(task.startTime))
        : (typeof task.estimatedTime === 'number' && task.estimatedTime > 0 ? task.estimatedTime : 60);
      updatedTask.startTime = time;
      updatedTask.endTime = formatMinutes(parseMinutes(time) + durationMin);
    } else {
      updatedTask.startTime = undefined;
      updatedTask.endTime = undefined;
    }
    await saveTask(updatedTask);
    showToast('任务已更新');
  };

  const handleTaskResize = async (taskId: string, newStartTime: string, newEndTime: string) => {
    const task = resolveCalendarTask(taskId);
    if (!task) return;
    await saveTask({
      ...task,
      startTime: newStartTime,
      endTime: newEndTime,
      updatedAt: new Date().toISOString(),
    });
    showToast('任务时间已更新');
  };

  const handleTaskRename = async (task: Task, title: string) => {
    await saveTask({ ...task, title, updatedAt: new Date().toISOString() });
    await fetchData();
    showToast('已更新日程标题');
  };

  const handleTaskSceneChange = async (task: Task, scene: NonNullable<Task['scene']>) => {
    await saveTask({ ...task, scene, updatedAt: new Date().toISOString() });
    await fetchData();
    showToast('已更新任务分类');
  };

  const handleTaskUnslot = async (task: Task) => {
    await saveTask({
      ...task,
      startTime: undefined,
      endTime: undefined,
      updatedAt: new Date().toISOString(),
    });
    await fetchData();
    setSelection({ type: 'task', id: task.id });
    showToast('已移回待排任务');
  };

  const handleCourseUpdate = async (course: Course) => {
    await saveCourse(course);
    await fetchData();
    showToast('课程信息已更新');
  };

  const handleStartFocusCourse = (course: Course) => {
    const today = dayjs().format('YYYY-MM-DD');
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
  ) => {
    if (skipped && exception) {
      await softDeleteCourseException(exception.id);
      await fetchData();
      showToast('已恢复本周行课');
      return;
    }
    await saveCourseException({
      id: globalThis.crypto?.randomUUID?.() ?? `course-exception-${Date.now()}`,
      courseId: course.id,
      originalDate: date,
      type: 'cancel',
      reason: '本周调休',
      deletedAt: null,
    });
    await fetchData();
    showToast('本周已标记调休');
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
    await saveTask({
      id: globalThis.crypto?.randomUUID?.() ?? `task-${Date.now()}`,
      title: input.title,
      status: 'todo',
      scene: 'life',
      quadrant: 'q3',
      dateMode: 'single',
      planDate: input.date,
      startDate: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      estimatedTime: input.startTime && input.endTime
        ? Math.max(15, parseMinutes(input.endTime) - parseMinutes(input.startTime))
        : 30,
      timeSpent: 0,
      isDailyPlan: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await fetchData();
    showToast(input.startTime ? '已添加日程' : '已添加全天事项');
  };

  const activeCourses = useMemo(() => (
    (data?.courses ?? []).filter((course) => !course.deletedAt)
  ), [data?.courses]);

  const weekTasks = useMemo(() => {
    if (!data) return [];
    const startStr = weekStart.format('YYYY-MM-DD');
    const endStr = weekEnd.format('YYYY-MM-DD');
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
    return [...baseTasks, ...recurring];
  }, [data, weekStart, weekEnd]);

  const backlogTasks = useMemo(() => (
    (data?.tasks ?? [])
      .filter((task) => !task.deletedAt && task.status !== 'completed' && !task.startTime)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  ), [data?.tasks]);

  const monthTitle = useMemo(() => {
    const first = weekDays[0];
    const last = weekDays[6];
    if (first.year() === last.year()) {
      if (first.month() === last.month()) return `${first.year()} 年 ${first.month() + 1} 月`;
      return `${first.year()} 年 ${first.month() + 1}–${last.month() + 1} 月`;
    }
    return `${first.year()}/${first.month() + 1}–${last.year()}/${last.month() + 1}`;
  }, [weekDays]);

  const activeScheduleForCourse = (course: Course, scheduleId?: string): CourseSchedule | null => (
    course.schedule.find((schedule) => schedule.id === scheduleId) ?? course.schedule[0] ?? null
  );

  const openWeeklyReflection = () => {
    if (!data) {
      setIsReflectionLauncherVisible(true);
      return;
    }
    const configuredStartOfWeek = data.settings?.schedule?.startOfWeek ?? 1;
    const currentWeekRange = getWeekRange(dayjs(), configuredStartOfWeek);
    const viewedWeekRange = getWeekRange(currentDate, configuredStartOfWeek);
    const isFirstDayOfWeek = currentDate.day() === configuredStartOfWeek;
    const isViewingCurrentWeek = viewedWeekRange.start.isSame(currentWeekRange.start, 'day');
    const targetDate = (isFirstDayOfWeek && isViewingCurrentWeek)
      ? currentDate.subtract(1, 'week')
      : currentDate;
    setWeeklyReviewDate(targetDate);
    setIsReflectionLauncherVisible(true);
  };

  const openAIAssistant = () => {
    if (!onOpenAIAssistant || !data) return;
    const studyTasks = weekTasks.filter((task) => task.scene === 'study');
    onOpenAIAssistant(buildAIAssistantLaunchRequest('calendar', {
      initialIntent: 'coach',
      activeDate: weekStart.format('YYYY-MM-DD'),
      suggestedInput: '请结合本周课程、任务和周回顾，帮我分析安排、找风险并给后续建议：\n\n',
      contextSummary: buildCalendarAIContextSummary({
        weekStart: weekStart.format('YYYY-MM-DD'),
        weekEnd: weekEnd.format('YYYY-MM-DD'),
        semesterName: currentSemester?.name,
        currentWeekNumber: weekNum,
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
          && review.startDate === weekStart.format('YYYY-MM-DD')
          && review.endDate === weekEnd.format('YYYY-MM-DD')
        ))),
      }),
      sourceState: { viewedDate: currentDate.format('YYYY-MM-DD') },
    }));
  };

  const handleQuickSchedule = async (task: Task) => {
    if (!data) return;
    const targetDate = weekDays.some((day) => day.isSame(dayjs(), 'day'))
      ? dayjs()
      : weekDays[0];
    const duration = clampNumber(Math.round(task.estimatedTime || 45), 15, 180);
    const startHour = data.settings?.schedule.startHour ?? 8;
    const endHour = data.settings?.schedule.endHour ?? 22;
    const busy: Array<[number, number]> = [];
    const dateStr = targetDate.format('YYYY-MM-DD');
    resolveActiveCourseSessionsForWeek(
      activeCourses,
      weekDays,
      weekNum,
      data.courseExceptions || [],
    ).forEach((session) => {
      if (session.dateStr === dateStr) {
        busy.push([parseMinutes(session.startTime), parseMinutes(session.endTime)]);
      }
    });
    weekTasks.forEach((entry) => {
      if (!entry.startTime) return;
      const matches = entry.dateMode === 'range' && entry.startDate && entry.endDate
        ? dateStr >= entry.startDate && dateStr <= entry.endDate
        : (entry.startDate || entry.planDate) === dateStr;
      if (!matches) return;
      busy.push([
        parseMinutes(entry.startTime),
        entry.endTime ? parseMinutes(entry.endTime) : parseMinutes(entry.startTime) + 60,
      ]);
    });
    let slotStart = startHour * 60;
    for (; slotStart + duration <= endHour * 60; slotStart += 15) {
      const slotEnd = slotStart + duration;
      if (!busy.some(([busyStart, busyEnd]) => slotStart < busyEnd && slotEnd > busyStart)) break;
    }
    await saveTask({
      ...task,
      startDate: dateStr,
      planDate: dateStr,
      dateMode: 'single',
      startTime: formatMinutes(slotStart),
      endTime: formatMinutes(slotStart + duration),
      updatedAt: new Date().toISOString(),
    });
    showToast(`已排入 ${dateStr.slice(5).replace('-', '/')} ${formatMinutes(slotStart)}–${formatMinutes(slotStart + duration)}`);
    setSelection({ type: 'task', id: task.id });
    setRightOpen(true);
  };

  if (loading || !data) {
    return <PageLoadingState size={48} />;
  }

  const weekStartStr = weekStart.format('YYYY-MM-DD');
  const weekEndStr = weekEnd.format('YYYY-MM-DD');
  const currentWeekStart = getWeekRange(dayjs(), weekStartDay).start;
  const isCurrentWeek = weekStart.isSame(currentWeekStart, 'day');

  return (
    <div ref={shellRef} className="cal-shell calendar-paper-scene" id="page-calendar" data-testid="calendar-paper-scene">
      <header
        className="wb-topbar cal-topbar"
        role="toolbar"
        aria-label="日历工具栏"
        data-testid="calendar-paper-toolbar"
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('button, input, textarea, select, a, [role="button"]')) return;
          window.electronAPI?.toggleMaximize?.();
        }}
      >
        <div className="cal-topbar__left">
          <button
            type="button"
            className="paper-btn paper-btn--sm paper-btn--icon sidebar-toggle"
            id="cal-toggle-left-btn"
            data-side="left"
            aria-expanded={leftOpen}
            aria-label="切换侧边日期与待排栏"
            title="切换侧边日期与待排栏"
            onClick={() => {
              setLeftOpen((open) => {
                const next = !open;
                if (next && isNarrowStage) {
                  setRightOpen(false);
                }
                return next;
              });
            }}
          >
            <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M34.8 81H61.2C68.4876 81 72.1314 81 74.8635 79.47C76.7943 78.3886 78.3886 76.7943 79.47 74.8635C81 72.1314 81 68.4876 81 61.2V34.8C81 27.5124 81 23.8686 79.47 21.1365C78.3886 19.2057 76.7943 17.6114 74.8635 16.53C72.1314 15 68.4876 15 61.2 15H34.8C27.5124 15 23.8686 15 21.1365 16.53C19.2057 17.6114 17.6114 19.2057 16.53 21.1365C15 23.8686 15 27.5124 15 34.8V61.2C15 68.4876 15 72.1314 16.53 74.8635C17.6114 76.7943 19.2057 78.3886 21.1365 79.47C23.8686 81 27.5124 81 34.8 81Z" strokeWidth="6" stroke="currentColor" fill="none" /><path d="M57 15H61.2C68.4876 15 72.1314 15 74.8635 16.53C76.7943 17.6114 78.3886 19.2057 79.47 21.1365C81 23.8686 81 27.5124 81 34.8V61.2C81 68.4876 81 72.1314 79.47 74.8635C78.3886 76.7943 76.7943 78.3886 74.8635 79.47C72.1314 81 68.4876 81 61.2 81H57V15Z" strokeWidth="6" strokeLinejoin="round" stroke="currentColor" fill="none" /></svg>
          </button>

          <div className="cal-title-block">
            <img className="cal-hero-glyph" src={calendarHero} alt="" aria-hidden="true" />
            <h1 className="cal-month" id="cal-month-title">{monthTitle}</h1>
            <button
              type="button"
              className="cal-week-badge"
              id="cal-week-badge"
              aria-label={`${inSemester ? `第 ${weekNum} 周` : '学期外'}，${currentSemester?.name || '未设置学期'}，点击修改学期设置`}
              onClick={() => setIsSemesterConfigModalVisible(true)}
            >
              <span className="cal-week-badge__dot" aria-hidden="true" />
              <span id="cal-week-label">{inSemester ? `第 ${weekNum} 周` : '学期外'}</span>
              <span className="cal-week-badge__tip" id="cal-week-tip">
                {currentSemester?.name || '未设置学期'}（共 {semesterWeeks} 周）· {weekDays[0].format('M月D日')} - {weekDays[6].format('M月D日')}
              </span>
            </button>
          </div>

          <div className="cal-week-nav" role="group" aria-label="切换周次">
            <button type="button" className="cal-nav-btn" id="cal-prev-week-btn" aria-label="上一周" title="上一周" data-testid="calendar-prev-week-button" onClick={goPrevWeek}>
              <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M57 21L30 48L57 75" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" /></svg>
            </button>
            <button type="button" className={`cal-nav-btn cal-nav-btn--today${isCurrentWeek ? ' is-current' : ''}`} id="cal-today-btn" aria-label="回到本周" title="回到本周" data-testid="calendar-today-button" onClick={goToday}>本周</button>
            <button type="button" className="cal-nav-btn" id="cal-next-week-btn" aria-label="下一周" title="下一周" data-testid="calendar-next-week-button" onClick={goNextWeek}>
              <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M39 21L66 48L39 75" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" fill="none" /></svg>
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
                setRightOpen(false);
                return;
              }
              setSelection({ type: 'summary' });
              setRightOpen(true);
            }}
          >
            <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M24 74V52M48 74V26M72 74V42" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" /></svg>
            <span>本周概览</span>
          </button>
          <button type="button" className="cal-tool-btn" id="cal-course-manage-btn" aria-label="课程表管理" title="课程表管理" onClick={() => setIsCourseListModalVisible(true)}>
            <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M21 25.1623V72.8377C21 74.129 21.8263 75.2754 23.0513 75.6838L53.0513 85.6838C54.9939 86.3313 57 84.8854 57 82.8377V35.1623C57 33.871 56.1737 32.7246 54.9487 32.3162L24.9487 22.3162C23.0061 21.6687 21 23.1146 21 25.1623Z" strokeWidth="6" stroke="currentColor" fill="none" /><path d="M39 13.1623V60.8377C39 62.129 39.8263 63.2754 41.0513 63.6838L71.0513 73.6838C72.9939 74.3313 75 72.8854 75 70.8377V23.1623C75 21.871 74.1737 20.7246 72.9487 20.3162L42.9487 10.3162C41.0061 9.66869 39 11.1146 39 13.1623Z" strokeWidth="6" stroke="currentColor" strokeOpacity="0.36" fill="none" /></svg>
            <span>课程表</span>
          </button>
          <button type="button" className="cal-tool-btn" id="cal-semester-btn" aria-label="学期设置" title="学期设置" onClick={() => setIsSemesterConfigModalVisible(true)}>
            <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><rect x="14" y="20" width="68" height="60" rx="12" strokeWidth="6" stroke="currentColor" fill="none" /><path d="M14 38H82M32 14V26M64 14V26" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" /></svg>
            <span>学期</span>
          </button>
          <button
            type="button"
            className="paper-btn paper-btn--primary cal-new-btn"
            id="cal-new-event-btn"
            onClick={() => {
              setEditingTask(null);
              setTaskEditInitialDate(weekStartStr);
              setTaskEditInitialStartTime(undefined);
              setTaskEditInitialEndTime(undefined);
              setIsTaskEditModalVisible(true);
            }}
          >
            <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M15 48H81M48 15V81" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" /></svg>
            <span>新建日程</span>
          </button>
        </div>
      </header>

      <div className="cal-workbench" data-testid="calendar-paper-workbench">
        <div
          className="cal-rail-backdrop"
          id="cal-rail-backdrop"
          hidden={!(isNarrowStage && leftOpen)}
          onClick={() => setLeftOpen(false)}
        />
        <CalendarLeftRail
          open={leftOpen}
          month={miniMonth}
          startOfWeek={weekStartDay}
          weekNum={weekNum}
          weekDays={weekDays}
          courses={activeCourses}
          weekTasks={weekTasks}
          backlogTasks={backlogTasks}
          allTasks={data.tasks}
          taskOccurrences={data.taskOccurrences || []}
          currentSemester={currentSemester}
          courseExceptions={data.courseExceptions || []}
          layers={layers}
          quickSchedulingTaskId={selection.type === 'task' ? selection.id : null}
          onMonthChange={setMiniMonth}
          onSelectDate={handleSelectDate}
          onToggleLayer={handleLayerToggle}
          onResetLayers={() => setLayers(DEFAULT_LAYERS)}
          onBacklogClick={(task) => {
            setSelection({ type: 'task', id: task.id });
            setRightOpen(true);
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
          <div className="cal-grid-scroll scroll-hint-y" id="cal-grid-scroll">
            <WeekView
              date={currentDate}
              data={data}
              startHour={data.settings?.schedule.startHour}
              endHour={data.settings?.schedule.endHour}
              startOfWeek={data.settings?.schedule.startOfWeek}
              hiddenLayers={(Object.keys(layers) as CalendarLayerKey[]).filter((key) => !layers[key])}
              showTasks
              onTaskCheck={handleTaskCheck}
              onTaskClick={(task) => {
                setSelection({ type: 'task', id: task.id });
                setRightOpen(true);
              }}
              onTaskEdit={(task) => {
                setEditingTask(task);
                setTaskEditInitialDate(undefined);
                setTaskEditInitialStartTime(undefined);
                setTaskEditInitialEndTime(undefined);
                setIsTaskEditModalVisible(true);
              }}
              onCourseClick={(nextCourse, schedule) => {
                setSelection({ type: 'course', id: nextCourse.id, scheduleId: schedule.id });
                setRightOpen(true);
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
                  }
                : null}
            />
          </div>
          <div className={`cal-scrim${rightOpen ? ' is-on' : ''}`} id="cal-scrim" aria-hidden="true" onClick={() => setRightOpen(false)} />
          <CalendarInspector
            open={rightOpen}
            weekDays={weekDays}
            weekNum={weekNum}
            startHour={data.settings?.schedule.startHour ?? 8}
            endHour={data.settings?.schedule.endHour ?? 22}
            courses={activeCourses}
            weekTasks={weekTasks}
            allTasks={data.tasks}
            courseExceptions={data.courseExceptions || []}
            layers={layers}
            selected={selection}
            onClose={() => setRightOpen(false)}
            onSelect={setSelection}
            onCourseEdit={(nextCourse) => {
              setEditingCourse(nextCourse);
              setIsCourseEditModalVisible(true);
            }}
            onCourseDetail={(nextCourse) => {
              const targetSchedule = activeScheduleForCourse(nextCourse, selection.scheduleId);
              const targetDay = targetSchedule
                ? weekDays.find((day) => ((day.day() + 6) % 7) + 1 === targetSchedule.dayOfWeek)
                : undefined;
              setDetailCourse(nextCourse);
              setDetailSchedule(targetSchedule);
              setDetailDate(targetDay ? targetDay.format('YYYY-MM-DD') : weekStartStr);
              setIsCourseDetailModalVisible(true);
            }}
            onCourseUpdate={(nextCourse) => void handleCourseUpdate(nextCourse)}
            onToggleCourseSkip={(nextCourse, date, skipped, exception) => {
              void handleToggleCourseSkip(nextCourse, date, skipped, exception);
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
            onTaskUnslot={(nextTask) => void handleTaskUnslot(nextTask)}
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
          />
        ) : null}

        {viewingTask ? (
          isProjectTask(viewingTask) ? (
            <ProgressTaskInfoModal
              open={!!viewingTask}
              task={viewingTask}
              todayDate={dayjs().format('YYYY-MM-DD')}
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
              todayDate={dayjs().format('YYYY-MM-DD')}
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

        {isCourseDetailModalVisible ? (
          <CourseDetailModal
            visible={isCourseDetailModalVisible}
            onCancel={() => {
              setIsCourseDetailModalVisible(false);
              setDetailCourse(null);
              setDetailSchedule(null);
              setDetailDate(null);
            }}
            course={detailCourse}
            schedule={detailSchedule}
            date={detailDate}
            exceptions={data.courseExceptions || []}
            tasks={data.tasks}
            onEditCourse={(course) => {
              setIsCourseDetailModalVisible(false);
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
        ) : null}

        {isSemesterConfigModalVisible ? (
          <SemesterConfigModal
            visible={isSemesterConfigModalVisible}
            currentSemester={currentSemester}
            onCancel={() => setIsSemesterConfigModalVisible(false)}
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
            startDate={getWeekRange(weeklyReviewDate, weekStartDay).start}
            endDate={getWeekRange(weeklyReviewDate, weekStartDay).end}
            onOpenAIAssistant={onOpenAIAssistant}
          />
        ) : null}

        {isReflectionLauncherVisible ? (
          <WeeklyReflectionLauncherModal
            visible={isReflectionLauncherVisible}
            onClose={() => setIsReflectionLauncherVisible(false)}
            viewedWeekStart={weekStartStr}
            viewedWeekEnd={weekEndStr}
            viewedDate={currentDate.format('YYYY-MM-DD')}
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
        footer={[<Button key="close" onClick={() => setIsCourseListModalVisible(false)}>关闭</Button>]}
        width={600}
        fixedFooter
        closeLabel="关闭课程列表"
        dataTestId="course-list-paper-modal"
      >
        <div className="paper-form-stack">
          <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditingCourse(null);
                setIsCourseEditModalVisible(true);
                setIsCourseListModalVisible(false);
              }}
            >
              添加新课程
            </Button>
          </div>
          <section className="paper-section-card">
            <List
              dataSource={activeCourses}
              renderItem={(item) => (
                <List.Item
                  actions={[
                    <Button
                      type="text"
                      icon={<EditOutlined />}
                      onClick={() => {
                        setEditingCourse(item);
                        setIsCourseEditModalVisible(true);
                        setIsCourseListModalVisible(false);
                      }}
                    >
                      编辑
                    </Button>,
                  ]}
                >
                  <List.Item.Meta
                    avatar={<div style={{ width: 24, height: 24, borderRadius: 4, background: item.color }} />}
                    title={item.name}
                    description={(
                      <Space>
                        <span>{item.teacher || '无老师'}</span>
                        <span>|</span>
                        <span>{item.schedule.length} 个时间段</span>
                      </Space>
                    )}
                  />
                </List.Item>
              )}
              locale={{ emptyText: '暂无课程，快去添加吧' }}
            />
          </section>
        </div>
      </PaperModal>

      <div className="cal-toast" id="cal-toast" role="status" aria-live="polite" />
    </div>
  );
};

export default CalendarPage;
