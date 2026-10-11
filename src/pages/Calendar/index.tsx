// src/pages/Calendar/index.tsx
import React, { Suspense, lazy, useState, useEffect } from 'react';
import { Layout, App, Button, Space, List, Tag } from 'antd';
import { EditOutlined, PlusOutlined, RobotOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isoWeek from 'dayjs/plugin/isoWeek';
import advancedFormat from 'dayjs/plugin/advancedFormat';

import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { saveTask, setTaskCompleted } from '../../commands/tasks';
import { isProjectTask } from '../../services/projectRules';
import type { DBData, Task, TaskStatus, Course, Semester, CourseSchedule } from '../../types';
import { resolveRecurringOccurrenceTask, resolveTasksForDateRange } from '../../services/recurringTasks';
import WeekView from './components/WeekView';
import { getSemesterWeek, getWeekRange } from './utils';
import PageLoadingState from '../../components/PageLoadingState';
import { formatMonthDay, formatMonthTitle } from '../../utils/dateFormatting';
import type {
  AIAssistantCalendarSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';
import { buildCalendarAIContextSummary } from '../../shared/ai/entryContextSummary';
import { buildAIAssistantLaunchRequest } from '../../shared/ai/entrySourceUi';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../assets/figma-greenhouse/figmaAssetManifest';
import { GreenhouseModal } from '../../components/greenhouse-modal';

dayjs.extend(weekOfYear);
dayjs.extend(isoWeek);
dayjs.extend(advancedFormat);

const { Content } = Layout;

const TaskEditModal = lazy(() => import('../../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../../components/ProgressTaskInfoModal'));
const CourseEditModal = lazy(() => import('./components/CourseEditModal'));
const CourseDetailModal = lazy(() => import('./components/CourseDetailModal'));
const WeeklyReviewModal = lazy(() => import('./components/WeeklyReviewModal'));
const WeeklyReflectionLauncherModal = lazy(() => import('./components/WeeklyReflectionLauncherModal'));
const SemesterConfigModal = lazy(() => import('./components/SemesterConfigModal'));
const calendarFigmaAssets = figmaGreenhouseAssets.calendar;
const calendarFigmaGroups = figmaGreenhouseAssetGroups.calendar;

interface CalendarPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantCalendarSourceState | null;
  onRestoreStateApplied?: () => void;
}

const CalendarPage: React.FC<CalendarPageProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DBData | null>(null);
  const [currentDate, setCurrentDate] = useState(() => dayjs(restoreState?.viewedDate));
  const [weeklyReviewDate, setWeeklyReviewDate] = useState(() => dayjs(restoreState?.viewedDate));
  
  // Task Modals
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);
  const [taskEditInitialDate, setTaskEditInitialDate] = useState<string | undefined>();
  const [taskEditInitialStartTime, setTaskEditInitialStartTime] = useState<string | undefined>();
  const [taskEditInitialEndTime, setTaskEditInitialEndTime] = useState<string | undefined>();
  
  // Course Modals
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [detailCourse, setDetailCourse] = useState<Course | null>(null);
  const [detailSchedule, setDetailSchedule] = useState<CourseSchedule | null>(null);
  const [detailDate, setDetailDate] = useState<string | null>(null);
  const [isCourseEditModalVisible, setIsCourseEditModalVisible] = useState(false);
  const [isCourseListModalVisible, setIsCourseListModalVisible] = useState(false);
  const [isCourseDetailModalVisible, setIsCourseDetailModalVisible] = useState(false);
  
  // Weekly Review Modal
  const [isWeeklyReviewModalVisible, setIsWeeklyReviewModalVisible] = useState(false);
  // 周复盘中心（AI 复盘对话入口 + 历史回看 + 定时设置）
  const [isReflectionLauncherVisible, setIsReflectionLauncherVisible] = useState(false);
  
  // Semester Modal
  const [isSemesterConfigModalVisible, setIsSemesterConfigModalVisible] = useState(false);
  
  const { message } = App.useApp();

  useEffect(() => {
    if (!restoreState?.viewedDate) {
      return;
    }

    const restoredDate = dayjs(restoreState.viewedDate);
    setCurrentDate(restoredDate);
    setWeeklyReviewDate(restoredDate);
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  // Fetch Data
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
        setData((prev) => (
          prev
            ? {
                ...prev,
                taskOccurrences: detail.value as NonNullable<DBData['taskOccurrences']>,
              }
            : prev
        ));
      }
      if (detail.key === 'courses' && Array.isArray(detail.value)) {
        setData((prev) => (prev ? { ...prev, courses: detail.value as Course[] } : prev));
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  // Navigation handlers
    const goNextWeek = () => setCurrentDate(currentDate.add(1, 'week'));
    const goPrevWeek = () => setCurrentDate(currentDate.subtract(1, 'week'));
    const goToday = () => setCurrentDate(dayjs());

    const handleTaskCheck = async (taskId: string, checked: boolean) => {
        if (!data) return;
        const newTasks = data.tasks.map(t => 
            t.id === taskId ? { ...t, status: (checked ? 'completed' : 'todo') as TaskStatus, updatedAt: new Date().toISOString() } : t
        );
        // Optimistic update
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

        const event = new CustomEvent('start-focus-task', { detail: task });
        window.dispatchEvent(event);
    };

    const resolveCalendarTask = (taskId: string): Task | undefined => {
        if (!data) {
            return undefined;
        }

        if (taskId.includes(':')) {
            const [baseTaskId, occurrenceDate] = taskId.split(':');
            if (!baseTaskId || !occurrenceDate) {
                return undefined;
            }

            return resolveRecurringOccurrenceTask(data, baseTaskId, occurrenceDate);
        }

        return data.tasks.find((task) => task.id === taskId);
    };

    const handleTaskResize = async (taskId: string, newStartTime: string, newEndTime: string) => {
        if (!data) return;
        const updatedTask = resolveCalendarTask(taskId);
        if (!updatedTask) return;
        const nextTask = {
            ...updatedTask,
            startTime: newStartTime,
            endTime: newEndTime,
            updatedAt: new Date().toISOString(),
        };
        await saveTask(nextTask);
        message.success('任务时间已更新');
    };

    if (loading || !data) {
        return <PageLoadingState size={48} />;
    }

    const weekStartDay = data.settings?.schedule.startOfWeek ?? 1;
    const { start: startOfWeek, end: endOfWeek } = getWeekRange(currentDate, weekStartDay);
    
    const currentSemester = data.semesters.find(s => s.isCurrent) || data.semesters[0];
    const currentWeekNum = getSemesterWeek(startOfWeek, currentSemester);
    const startOfWeekStr = startOfWeek.format('YYYY-MM-DD');
    const endOfWeekStr = endOfWeek.format('YYYY-MM-DD');
    const recurringWeekTasks = resolveTasksForDateRange(data, {
        startDate: startOfWeekStr,
        endDate: endOfWeekStr,
    });
    const currentWeekCourseCount = data.courses.filter((course) =>
        !course.deletedAt && (!currentSemester || course.semesterId === currentSemester.id)).length;
    const currentWeekTaskCount = (
        data.tasks.filter((task) => {
        if (task.deletedAt) {
            return false;
        }

        if (task.dateMode === 'recurring') {
            return false;
        }

        const taskDate = task.planDate ?? task.startDate;
        return Boolean(taskDate && taskDate >= startOfWeekStr && taskDate <= endOfWeekStr);
    }).length + recurringWeekTasks.length);
    const hasWeeklyReview = data.weeklyReviews.some((review) =>
        !review.deletedAt
        && review.startDate === startOfWeekStr
        && review.endDate === endOfWeekStr);
    const activeWeekTasks = data.tasks.filter((task) => {
        if (task.deletedAt || task.dateMode === 'recurring') {
            return false;
        }

        const taskDate = task.planDate ?? task.startDate;
        return Boolean(taskDate && taskDate >= startOfWeekStr && taskDate <= endOfWeekStr);
    });
    const studyWeekTasks = activeWeekTasks.filter((task) => task.scene === 'study');
    const upcomingAcademicDeadlines = studyWeekTasks
        .slice()
        .sort((a, b) => (a.planDate ?? a.startDate ?? '').localeCompare(b.planDate ?? b.startDate ?? ''))
        .slice(0, 3)
        .map((task) => `${task.title}（${task.planDate ?? task.startDate}）`);
    const calendarAIContextSummary = buildCalendarAIContextSummary({
        weekStart: startOfWeekStr,
        weekEnd: endOfWeekStr,
        semesterName: currentSemester?.name,
        currentWeekNumber: currentWeekNum,
        weeklyCourseCount: currentWeekCourseCount,
        weeklyTaskCount: currentWeekTaskCount,
        studyTaskCount: studyWeekTasks.length,
        upcomingAcademicDeadlines,
        hasWeeklyReview,
    });
    const handleOpenCalendarAIAssistant = () => {
        if (!onOpenAIAssistant) {
            return;
        }

        onOpenAIAssistant(buildAIAssistantLaunchRequest('calendar', {
            initialIntent: 'coach',
            activeDate: startOfWeekStr,
            suggestedInput: '请结合本周课程、任务和周回顾，帮我分析安排、找风险并给后续建议：\n\n',
            contextSummary: calendarAIContextSummary,
            sourceState: {
                viewedDate: currentDate.format('YYYY-MM-DD'),
            },
        }));
    };

    return (
        <Layout
            data-testid="calendar-figma-scene"
            data-figma-background-asset={calendarFigmaGroups.sceneBackground}
            data-shared-greenhouse-background="true"
            className="calendar-figma-scene calendar-greenhouse"
            style={{
                height: '100%',
                backgroundColor: 'transparent',
                overflow: 'hidden',
            }}
        >
            <Content className="calendar-figma-scene__frame" style={{ height: '100%', display: 'grid', overflow: 'hidden' }}>
                {/* Header */}
        <div className="calendar-figma-toolbar" style={{ flexWrap: 'wrap' }}>
            <div className="calendar-figma-toolbar__title">
                <div>
                    <div className="calendar-figma-toolbar__month">
                        <span>
                            {formatMonthTitle(startOfWeek, data.settings)}
                        </span>
                        {currentSemester && (
                             <Tag className="calendar-figma-toolbar__week-tag">第 {currentWeekNum} 周</Tag>
                        )}
                    </div>
                    <div className="calendar-figma-toolbar__semester">
                        {currentSemester?.name || '未设置学期'}
                    </div>
                </div>
                <div className="calendar-figma-toolbar__nav">
                    <Button
                        aria-label="上一周"
                        icon={(
                            <img
                                data-testid="calendar-figma-toolbar-prev-icon"
                                data-figma-asset-name={calendarFigmaGroups.toolbar.navArrow}
                                className="calendar-figma-toolbar__nav-icon calendar-figma-toolbar__nav-icon--prev"
                                src={calendarFigmaAssets[calendarFigmaGroups.toolbar.navArrow]}
                                alt=""
                                aria-hidden="true"
                                draggable={false}
                            />
                        )}
                        onClick={goPrevWeek}
                    />
                    <Button
                        data-testid="calendar-figma-toolbar-today-button"
                        className="calendar-figma-toolbar__today-button"
                        onClick={goToday}
                    >
                        今天
                    </Button>
                    <Button
                        aria-label="下一周"
                        icon={(
                            <img
                                data-testid="calendar-figma-toolbar-next-icon"
                                data-figma-asset-name={calendarFigmaGroups.toolbar.navArrow}
                                className="calendar-figma-toolbar__nav-icon calendar-figma-toolbar__nav-icon--next"
                                src={calendarFigmaAssets[calendarFigmaGroups.toolbar.navArrow]}
                                alt=""
                                aria-hidden="true"
                                draggable={false}
                            />
                        )}
                        onClick={goNextWeek}
                    />
                </div>
            </div>

            <img
                data-testid="calendar-figma-toolbar-plant"
                className="calendar-figma-toolbar__plant"
                src={calendarFigmaAssets[calendarFigmaGroups.toolbar.centerPlant]}
                alt=""
                aria-hidden="true"
                draggable={false}
            />

            <div className="calendar-figma-toolbar__actions">
                <span className="calendar-figma-toolbar__range">
                    {formatMonthDay(startOfWeek, data.settings)} - {formatMonthDay(endOfWeek, data.settings)}
                </span>
                <Button
                    data-testid="calendar-ai-chat-entry"
                    icon={<RobotOutlined />}
                    disabled={!onOpenAIAssistant}
                    onClick={handleOpenCalendarAIAssistant}
                    title="打开 AI 助手"
                    className="calendar-figma-action calendar-figma-action--ghost"
                >
                    AI 助手
                </Button>
                <Button 
                    type="primary" 
                    icon={(
                        <img
                            data-testid="calendar-figma-action-icon-new-task"
                            className="calendar-figma-action__icon"
                            src={calendarFigmaAssets[calendarFigmaGroups.toolbar.newTaskIcon]}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                        />
                    )}
                    className="calendar-figma-action calendar-figma-action--primary"
                    onClick={() => {
                        setEditingTask(null);
                        setIsTaskEditModalVisible(true);
                    }}
                >
                    新建任务
                </Button>
                <Button 
                    icon={(
                        <img
                            data-testid="calendar-figma-action-icon-course"
                            className="calendar-figma-action__icon"
                            src={calendarFigmaAssets[calendarFigmaGroups.toolbar.courseIcon]}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                        />
                    )}
                    className="calendar-figma-action"
                    onClick={() => setIsCourseListModalVisible(true)}
                >
                    课程管理
                </Button>
                <Button
                    data-testid="calendar-open-weekly-review"
                    icon={(
                        <img
                            data-testid="calendar-figma-action-icon-weekly-review"
                            className="calendar-figma-action__icon"
                            src={calendarFigmaAssets[calendarFigmaGroups.toolbar.courseIcon]}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                        />
                    )}
                    className="calendar-figma-action"
                    onClick={() => {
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

                        // 手写周回顾沿用既有目标周语义，从复盘中心的次入口打开。
                        setWeeklyReviewDate(targetDate);
                        setIsReflectionLauncherVisible(true);
                    }}
                >
                    本周总结
                </Button>
                <Button
                    icon={(
                        <img
                            data-testid="calendar-figma-action-icon-settings"
                            className="calendar-figma-action__settings-icon"
                            src={calendarFigmaAssets[calendarFigmaGroups.toolbar.settingsIcon]}
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                        />
                    )}
                    className="calendar-figma-settings-button"
                    onClick={() => setIsSemesterConfigModalVisible(true)}
                    title="学期设置"
                />
            </div>
        </div>

        {/* Calendar Body */}
        <div className="calendar-figma-week-board" style={{ minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <WeekView 
                date={currentDate} 
                data={data}
                startHour={data.settings?.schedule.startHour}
                endHour={data.settings?.schedule.endHour}
                startOfWeek={data.settings?.schedule.startOfWeek}
                onTaskCheck={handleTaskCheck}
                onTaskClick={(task) => {
                    setViewingTask(task);
                }}
                onTaskEdit={(task) => {
                    setViewingTask(null);
                    setEditingTask(task);
                    setTaskEditInitialDate(undefined);
                    setTaskEditInitialStartTime(undefined);
                    setTaskEditInitialEndTime(undefined);
                    setIsTaskEditModalVisible(true);
                }}
                onCourseClick={(course, schedule, date) => {
                    setDetailCourse(course);
                    setDetailSchedule(schedule);
                    setDetailDate(date);
                    setIsCourseDetailModalVisible(true);
                }}
                onTaskDrop={async (taskId, date, time) => {
                    if (!data) return;
                    const task = resolveCalendarTask(taskId);
                    if (!task) return;
                    
                    const updatedTask = { ...task, updatedAt: new Date().toISOString() };
                    
                    // Force update date to target
                    updatedTask.startDate = date;
                    updatedTask.planDate = date; // Sync legacy field
                    updatedTask.dateMode = 'single'; // Enforce single for now
                    
                    if (time) {
                        const toMinutes = (t: string) => {
                            const [h, m] = t.split(':').map(Number);
                            return (h * 60) + m;
                        };
                        const toTime = (mins: number) => {
                            mins = Math.max(0, Math.min(23 * 60 + 59, mins));
                            const h = Math.floor(mins / 60);
                            const m = mins % 60;
                            return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
                        };

                        updatedTask.startTime = time;
                        const durationMin = (task.startTime && task.endTime)
                            ? Math.max(1, toMinutes(task.endTime) - toMinutes(task.startTime))
                            : (typeof task.estimatedTime === 'number' && task.estimatedTime > 0 ? task.estimatedTime : 60);
                        updatedTask.endTime = toTime(toMinutes(time) + durationMin);
                    }
                    
                    await saveTask(updatedTask);
                    message.success('任务已更新');
                }}
                onTaskMove={async (taskId, date, startTime, endTime) => {
                    if (!data) return;
                    const task = resolveCalendarTask(taskId);
                    if (!task) return;

                    const updatedTask = { 
                        ...task, 
                        startDate: date,
                        planDate: date,
                        dateMode: 'single',
                        startTime,
                        endTime,
                        updatedAt: new Date().toISOString() 
                    } as Task;

                    await saveTask(updatedTask);
                    message.success('任务已移动');
                }}
                onStartFocus={handleStartFocus}
                onTaskResize={handleTaskResize}
            />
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
                        onEdit={(t) => {
                            setViewingTask(null);
                            setEditingTask(t);
                            setTaskEditInitialDate(undefined);
                            setTaskEditInitialStartTime(undefined);
                            setTaskEditInitialEndTime(undefined);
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
                        todayDate={dayjs().format('YYYY-MM-DD')}
                        onClose={() => setViewingTask(null)}
                        onEdit={(t) => {
                            setViewingTask(null);
                            setEditingTask(t);
                            setTaskEditInitialDate(undefined);
                            setTaskEditInitialStartTime(undefined);
                            setTaskEditInitialEndTime(undefined);
                            setIsTaskEditModalVisible(true);
                        }}
                        onChanged={() => {
                            fetchData();
                        }}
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
                    exceptions={data?.courseExceptions || []}
                    tasks={data?.tasks || []}
                    onEditCourse={(c) => {
                        setIsCourseDetailModalVisible(false);
                        setEditingCourse(c);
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
                    viewedWeekStart={startOfWeek.format('YYYY-MM-DD')}
                    viewedWeekEnd={endOfWeek.format('YYYY-MM-DD')}
                    viewedDate={currentDate.format('YYYY-MM-DD')}
                    onOpenAIAssistant={onOpenAIAssistant}
                    onOpenHandwrittenReview={() => setIsWeeklyReviewModalVisible(true)}
                />
            ) : null}
        </Suspense>

        <GreenhouseModal
            title="课程列表"
            open={isCourseListModalVisible}
            subtitle={`当前共 ${data.courses.length} 门课程`}
            onClose={() => setIsCourseListModalVisible(false)}
            kind="detail"
            size="standard"
            footer={[
                <Button key="close" onClick={() => setIsCourseListModalVisible(false)}>关闭</Button>
            ]}
            width={600}
            fixedFooter
            closeLabel="关闭课程列表"
            dataTestId="course-list-greenhouse-modal"
        >
            <div className="greenhouse-modal-form-stack">
            <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
                 <Button 
                    type="primary" 
                    icon={<PlusOutlined />}
                    onClick={() => {
                        setEditingCourse(null);
                        setIsCourseEditModalVisible(true);
                        // Don't close list modal, so user can return to it? 
                        // Better to close list modal or keep it open?
                        // Let's close it for simplicity as CourseEditModal is heavy
                        setIsCourseListModalVisible(false);
                    }}
                >
                    添加新课程
                </Button>
            </div>
            <section className="greenhouse-modal-section-card">
            <List
                dataSource={data.courses}
                renderItem={item => (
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
                            </Button>
                        ]}
                    >
                        <List.Item.Meta
                            avatar={<div style={{ width: 24, height: 24, borderRadius: 4, background: item.color }} />}
                            title={item.name}
                            description={
                                <Space>
                                    <span>{item.teacher || '无老师'}</span>
                                    <span>|</span>
                                    <span>{item.schedule.length} 个时间段</span>
                                </Space>
                            }
                        />
                    </List.Item>
                )}
                locale={{ emptyText: '暂无课程，快去添加吧' }}
            />
            </section>
            </div>
        </GreenhouseModal>

      </Content>
    </Layout>
  );
};

export default CalendarPage;
