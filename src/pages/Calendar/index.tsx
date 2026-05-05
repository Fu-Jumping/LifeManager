// src/pages/Calendar/index.tsx
import React, { Suspense, lazy, useState, useEffect } from 'react';
import { Layout, Spin, App, Typography, Button, Space, Modal, List, Tag, Alert } from 'antd';
import { LeftOutlined, RightOutlined, CalendarOutlined, PlusOutlined, SettingOutlined, EditOutlined, RobotOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isoWeek from 'dayjs/plugin/isoWeek';
import advancedFormat from 'dayjs/plugin/advancedFormat';

import { getDB, DB_UPDATED_EVENT } from '../../services/db';
import { saveTask, setTaskCompleted } from '../../commands/tasks';
import { isProjectTask } from '../../services/projectRules';
import type { DBData, Task, TaskStatus, Course, Semester, CourseSchedule } from '../../types';
import WeekView from './components/WeekView';
import { getSemesterWeek, getWeekRange } from './utils';
import CustomLoading from '../../components/CustomLoading';
import { formatMonthDay, formatMonthTitle } from '../../utils/dateFormatting';
import {
    buildAIAssistantLaunchRequest,
    getAIAssistantEntrySourceUi,
} from '../../shared/ai/entrySourceUi';
import { buildCalendarAIContextSummary } from '../../shared/ai/entryContextSummary';
import { buildPendingMemoryReminder } from '../../services/aiPendingMemoryReminder';
import type {
  AIAssistantCalendarSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';

dayjs.extend(weekOfYear);
dayjs.extend(isoWeek);
dayjs.extend(advancedFormat);

const { Content } = Layout;
const { Title, Text } = Typography;

const TaskEditModal = lazy(() => import('../../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../../components/ProgressTaskInfoModal'));
const CourseEditModal = lazy(() => import('./components/CourseEditModal'));
const CourseDetailModal = lazy(() => import('./components/CourseDetailModal'));
const WeeklyReviewModal = lazy(() => import('./components/WeeklyReviewModal'));
const SemesterConfigModal = lazy(() => import('./components/SemesterConfigModal'));

interface CalendarPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantCalendarSourceState | null;
  onRestoreStateApplied?: () => void;
}

const ACADEMIC_DEADLINE_KEYWORD = /(考试|测验|作业|实验|论文|quiz|exam|deadline|ddl)/i;
const buildAcademicDeadlineLabel = (task: Task): string => {
    const taskDate = task.planDate ?? task.startDate;
    return taskDate ? `${task.title}（${taskDate}）` : task.title;
};

const CalendarPage: React.FC<CalendarPageProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const calendarSourceUi = getAIAssistantEntrySourceUi('calendar');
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

    const handleTaskResize = async (taskId: string, newStartTime: string, newEndTime: string) => {
        if (!data) return;
        const updatedTask = data.tasks.find((t) => t.id === taskId);
        if (!updatedTask) return;
        const nextTask = {
            ...updatedTask,
            startTime: newStartTime,
            endTime: newEndTime,
            updatedAt: new Date().toISOString(),
        };
        const newTasks = data.tasks.map(t => 
            t.id === taskId ? nextTask : t
        );
        setData({ ...data, tasks: newTasks });
        await saveTask(nextTask);
        message.success('任务时间已更新');
    };

    if (loading || !data) {
        return <CustomLoading size={48} style={{ marginTop: 100 }} />;
    }

    const weekStartDay = data.settings?.schedule.startOfWeek ?? 1;
    const { start: startOfWeek, end: endOfWeek } = getWeekRange(currentDate, weekStartDay);
    
    const currentSemester = data.semesters.find(s => s.isCurrent) || data.semesters[0];
    const currentWeekNum = getSemesterWeek(startOfWeek, currentSemester);
    const startOfWeekStr = startOfWeek.format('YYYY-MM-DD');
    const endOfWeekStr = endOfWeek.format('YYYY-MM-DD');
    const currentWeekCourseCount = data.courses.filter((course) =>
        !course.deletedAt && (!currentSemester || course.semesterId === currentSemester.id)).length;
    const currentWeekTaskCount = data.tasks.filter((task) => {
        if (task.deletedAt) {
            return false;
        }

        const taskDate = task.planDate ?? task.startDate;
        return Boolean(taskDate && taskDate >= startOfWeekStr && taskDate <= endOfWeekStr);
    }).length;
    const hasWeeklyReview = data.weeklyReviews.some((review) =>
        !review.deletedAt
        && review.startDate === startOfWeekStr
        && review.endDate === endOfWeekStr);
    const currentWeekCourseNames = data.courses
        .filter((course) => !course.deletedAt && (!currentSemester || course.semesterId === currentSemester.id))
        .slice(0, 5)
        .map((course) => course.name);
    const currentWeekTaskTitles = data.tasks
        .filter((task) => {
            if (task.deletedAt) {
                return false;
            }

            const taskDate = task.planDate ?? task.startDate;
            return Boolean(taskDate && taskDate >= startOfWeekStr && taskDate <= endOfWeekStr);
        })
        .slice(0, 5)
        .map((task) => task.title);
    const currentWeekStudyTasks = data.tasks
        .filter((task) => {
            if (task.deletedAt || task.scene !== 'study') {
                return false;
            }

            const taskDate = task.planDate ?? task.startDate;
            return Boolean(taskDate && taskDate >= startOfWeekStr && taskDate <= endOfWeekStr);
        })
        .slice(0, 8);
    const currentWeekStudyTaskTitles = currentWeekStudyTasks
        .slice(0, 5)
        .map((task) => task.title);
    const currentWeekAcademicDeadlineTitles = currentWeekStudyTasks
        .filter((task) => ACADEMIC_DEADLINE_KEYWORD.test(`${task.title} ${task.description ?? ''}`))
        .slice(0, 4)
        .map((task) => buildAcademicDeadlineLabel(task));
    const calendarBaseContextSummary = buildCalendarAIContextSummary({
        weekStart: startOfWeekStr,
        weekEnd: endOfWeekStr,
        semesterName: currentSemester?.name,
        currentWeekNumber: currentWeekNum,
        weeklyCourseCount: currentWeekCourseCount,
        weeklyTaskCount: currentWeekTaskCount,
        studyTaskCount: currentWeekStudyTasks.length,
        upcomingAcademicDeadlines: currentWeekAcademicDeadlineTitles,
        hasWeeklyReview,
    });
    const calendarMemoryReminder = buildPendingMemoryReminder(
        data.aiMemoryCards,
        {
            surface: 'calendar',
            activeDate: currentDate.format('YYYY-MM-DD'),
            weekStart: startOfWeekStr,
            weekEnd: endOfWeekStr,
        },
    );
    const handleOpenCalendarAI = (
        mode: 'weekly' | 'coach' | 'pending-memory' = 'weekly',
    ) => {
        const pendingReminderItems = calendarMemoryReminder?.items ?? [];
        const suggestedInput = mode === 'coach'
            ? [
                currentWeekCourseNames.length > 0
                    ? `本周课程：\n${currentWeekCourseNames.map((item) => `- ${item}`).join('\n')}`
                    : '本周课程还没整理完整，请按现有周历信息帮我给出学习推进建议。',
                currentWeekStudyTaskTitles.length > 0
                    ? `本周学习任务：\n${currentWeekStudyTaskTitles.map((item) => `- ${item}`).join('\n')}`
                    : null,
                currentWeekAcademicDeadlineTitles.length > 0
                    ? `近期考试/作业提醒：\n${currentWeekAcademicDeadlineTitles.map((item) => `- ${item}`).join('\n')}`
                    : '近期考试/作业提醒：暂无明确提醒，请按课程进度补齐可能的考试或作业节点。',
                '请基于以上信息给出三部分结果：1) 课程推进建议；2) 可导入任务区的复习拆解候选；3) 考试/作业提醒草稿（若日期不确定请明确追问）。',
            ].filter(Boolean).join('\n\n')
            : mode === 'pending-memory'
                ? [
                    pendingReminderItems.length > 0
                        ? [
                            '待确认记忆线索：',
                            pendingReminderItems.map((item) => {
                                const sourceSuffix = item.sourceLabel
                                    ? `（来源：${item.sourceLabel}${item.sourceDate ? `，${item.sourceDate}` : ''}）`
                                    : '';
                                return `- ${item.title}：${item.summary}${sourceSuffix}`;
                            }).join('\n'),
                        ].join('\n')
                        : '当前有待确认记忆，但线索信息不足，请先补全可确认内容。',
                    currentWeekCourseNames.length > 0
                        ? `本周课程：\n${currentWeekCourseNames.map((item) => `- ${item}`).join('\n')}`
                        : null,
                    currentWeekTaskTitles.length > 0
                        ? `本周任务：\n${currentWeekTaskTitles.map((item) => `- ${item}`).join('\n')}`
                        : null,
                    '请先给我追问清单，再生成可确认的记忆草稿，并补上本周整理和学业推进建议。',
                ].filter(Boolean).join('\n\n')
            : [
                currentWeekCourseNames.length > 0
                    ? `本周课程：\n${currentWeekCourseNames.map((item) => `- ${item}`).join('\n')}`
                    : null,
                currentWeekTaskTitles.length > 0
                    ? `本周任务：\n${currentWeekTaskTitles.map((item) => `- ${item}`).join('\n')}`
                    : null,
                calendarSourceUi.defaultSuggestedInput.trim(),
            ].filter(Boolean).join('\n\n');
        const contextSummary = mode === 'coach'
            ? [
                calendarBaseContextSummary,
                currentWeekStudyTaskTitles.length > 0
                    ? `学业任务重点：${currentWeekStudyTaskTitles.join(' / ')}`
                    : '学业任务重点为空',
                currentWeekAcademicDeadlineTitles.length > 0
                    ? `考试/作业提醒：${currentWeekAcademicDeadlineTitles.join(' / ')}`
                    : '考试/作业提醒：暂无明确提醒',
                '当前入口：学业陪跑',
            ].join('；')
            : mode === 'pending-memory'
                ? [
                    calendarBaseContextSummary,
                    calendarMemoryReminder?.headline ?? '当前待确认记忆线索需要补全',
                    '当前入口：待确认记忆补全',
                ].join('；')
            : [
                calendarBaseContextSummary,
                currentWeekTaskTitles.length > 0
                    ? `本周任务重点：${currentWeekTaskTitles.join(' / ')}`
                    : '本周任务重点为空',
                '当前入口：本周整理',
            ].join('；');

        onOpenAIAssistant?.(buildAIAssistantLaunchRequest('calendar', {
            initialIntent: mode === 'coach' ? 'coach' : undefined,
            suggestedInput,
            contextSummary,
            activeDate: currentDate.format('YYYY-MM-DD'),
            sourceState: {
                viewedDate: currentDate.format('YYYY-MM-DD'),
            },
        }));
    };

    return (
        <Layout style={{ height: '100%', background: 'transparent', borderRadius: 16, overflow: 'hidden' }}>
            <Content style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* Header */}
        <div style={{ 
            padding: '16px 24px', 
            background: 'var(--color-bg-container)', 
            borderBottom: '1px solid var(--color-border-light)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexShrink: 0
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Title level={4} style={{ margin: 0 }}>
                            {formatMonthTitle(startOfWeek, data.settings)}
                        </Title>
                        {currentSemester && (
                             <Tag color="blue">第 {currentWeekNum} 周</Tag>
                        )}
                    </div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                        {currentSemester?.name || '未设置学期'}
                    </Text>
                </div>
                <Space>
                    <Button icon={<LeftOutlined />} onClick={goPrevWeek} />
                    <Button onClick={goToday}>今天</Button>
                    <Button icon={<RightOutlined />} onClick={goNextWeek} />
                </Space>
            </div>

            <Space>
                <Text type="secondary">
                    {formatMonthDay(startOfWeek, data.settings)} - {formatMonthDay(endOfWeek, data.settings)}
                </Text>
                <Button 
                    type="primary" 
                    icon={<PlusOutlined />}
                    onClick={() => {
                        setEditingTask(null);
                        setIsTaskEditModalVisible(true);
                    }}
                >
                    新建任务
                </Button>
                <Button 
                    icon={<CalendarOutlined />}
                    onClick={() => setIsCourseListModalVisible(true)}
                >
                    课程管理
                </Button>
                <Button 
                    data-testid="calendar-open-weekly-review"
                    onClick={() => {
                        if (!data) {
                            setIsWeeklyReviewModalVisible(true);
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
                        setIsWeeklyReviewModalVisible(true);
                    }}
                >
                    本周总结
                </Button>
                <Button
                    icon={<RobotOutlined />}
                    onClick={() => handleOpenCalendarAI('weekly')}
                    data-testid="calendar-ai-entry"
                >
                    {calendarSourceUi.entryButtonLabel}
                </Button>
                <Button
                    icon={<RobotOutlined />}
                    onClick={() => handleOpenCalendarAI('coach')}
                    data-testid="calendar-ai-coach-entry"
                >
                    AI 学业陪跑
                </Button>
                <Button
                    icon={<SettingOutlined />}
                    onClick={() => setIsSemesterConfigModalVisible(true)}
                    title="学期设置"
                />
            </Space>
        </div>

        {calendarMemoryReminder ? (
            <Alert
                data-testid="calendar-pending-memory-reminder"
                type="info"
                showIcon
                style={{ margin: '12px 16px 0', borderRadius: 12 }}
                title={calendarMemoryReminder.headline}
                description={(
                    <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Text type="secondary">
                            {calendarMemoryReminder.detail}
                        </Text>
                        {calendarMemoryReminder.items.map((item) => (
                            <div key={item.id}>
                                <Text strong>{item.title}</Text>
                                <Text type="secondary">{`：${item.summary}`}</Text>
                                {item.sourceLabel ? (
                                    <div>
                                        <Text type="secondary" style={{ fontSize: 12 }}>
                                            {item.sourceDate
                                                ? `最近线索：${item.sourceLabel} · ${item.sourceDate}`
                                                : `最近线索：${item.sourceLabel}`}
                                        </Text>
                                    </div>
                                ) : null}
                            </div>
                        ))}
                        <div>
                            <Button
                                data-testid="calendar-pending-memory-ai-button"
                                size="small"
                                icon={<RobotOutlined />}
                                onClick={() => handleOpenCalendarAI('pending-memory')}
                            >
                                带着这些线索去 AI
                            </Button>
                        </div>
                    </Space>
                )}
            />
        ) : null}

        {/* Calendar Body */}
        <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--color-bg-container)' }}>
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
                    const task = data.tasks.find(t => t.id === taskId);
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
                    
                    const newTasks = data.tasks.map(t => t.id === taskId ? updatedTask : t);
                    setData({ ...data, tasks: newTasks });
                    await saveTask(updatedTask);
                    message.success('任务已更新');
                }}
                onTaskMove={async (taskId, date, startTime, endTime) => {
                    if (!data) return;
                    const task = data.tasks.find(t => t.id === taskId);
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

                    const newTasks = data.tasks.map(t => t.id === taskId ? updatedTask : t);
                    setData({ ...data, tasks: newTasks });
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
        </Suspense>

        <Modal
            title="课程列表"
            open={isCourseListModalVisible}
            onCancel={() => setIsCourseListModalVisible(false)}
            footer={[
                <Button key="close" onClick={() => setIsCourseListModalVisible(false)}>关闭</Button>
            ]}
            width={600}
        >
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
        </Modal>

      </Content>
    </Layout>
  );
};

export default CalendarPage;
