// src/pages/Calendar/index.tsx
import React, { Suspense, lazy, useState, useEffect } from 'react';
import { Layout, App, Typography, Button, Space, Modal, List, Tag } from 'antd';
import { LeftOutlined, RightOutlined, CalendarOutlined, PlusOutlined, SettingOutlined, EditOutlined } from '@ant-design/icons';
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

    return (
        <Layout style={{ height: '100%', background: 'transparent', borderRadius: 16, overflow: 'hidden' }}>
            <Content style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* Header */}
        <div style={{ 
            padding: '16px clamp(16px, 3vw, 24px)', 
            background: 'var(--color-bg-container)', 
            borderBottom: '1px solid var(--color-border-light)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 16,
            flexShrink: 0
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', minWidth: 0 }}>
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
                <Space wrap>
                    <Button icon={<LeftOutlined />} onClick={goPrevWeek} />
                    <Button onClick={goToday}>今天</Button>
                    <Button icon={<RightOutlined />} onClick={goNextWeek} />
                </Space>
            </div>

            <Space wrap>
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
                    icon={<SettingOutlined />}
                    onClick={() => setIsSemesterConfigModalVisible(true)}
                    title="学期设置"
                />
            </Space>
        </div>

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
