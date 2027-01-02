import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { App, Form, Space, Empty, Select, DatePicker } from 'antd';
import {
  DragDropContext,
  Droppable,
  Draggable,
  type DraggableProvided,
  type DraggableStateSnapshot,
  type DropResult,
} from '@hello-pangea/dnd';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import type { DBData, Task } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES, type TaskScene } from '../utils/constants';
import { getTaskSceneDSTagColor, getTaskSceneTextColor } from '../utils/taskTagColors';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { isProjectTask } from '../services/projectRules';
import { getTomorrowPlanTasks } from '../utils/dailySummaryExport';
import { useLogicalToday } from '../hooks/useLogicalToday';
import { normalizeDayStartHour, parseHourMinute, parseStrictDateInput } from '../utils/logicalDate';
import { isRegularTaskVisibleOnDate } from '../utils/taskDateVisibility';
import { patchTask, saveTask, setTaskPlanDate } from '../commands/tasks';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import { isImeComposingEvent } from '../utils/interactionGuards';

import { useTheme } from '../context/ThemeContext';
import { getDefaultTaskColorForTheme } from '../shared/taskDefaults';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import { IconLabel } from './generated-icons/IconLabel';
import { DSButton, DSGhostButton, DSInput, DSTag, DSTextarea, FigmaIcon, type DSTagColor } from './design-system';

const formatTaskTimeLabel = (startTime?: string, endTime?: string): string | null => {
  if (startTime && endTime) {
    return `${startTime} - ${endTime}`;
  }
  if (startTime) {
    return `${startTime} 开始`;
  }
  if (endTime) {
    return `${endTime} 结束`;
  }
  return null;
};

const isMultiDayRangeTask = (task: Task): boolean => Boolean(
  task.dateMode !== 'single'
  && task.startDate
  && task.endDate
  && task.startDate !== task.endDate,
);

const { Option } = Select;
const { RangePicker } = DatePicker;

interface TomorrowPlanningModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  targetDate?: string;
  onOpenTaskManager?: () => void;
}

const TomorrowPlanningModal: React.FC<TomorrowPlanningModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  targetDate,
  onOpenTaskManager,
}) => {
  const { message, modal } = App.useApp();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskOccurrences, setTaskOccurrences] = useState<NonNullable<DBData['taskOccurrences']>>([]);
  const [dayStartHour, setDayStartHour] = useState(0);
  const [startOfWeek, setStartOfWeek] = useState<0 | 1>(1);
  const addTaskDiscardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const addTaskDirtyRef = useRef(false);
  const [showTaskPool, setShowTaskPool] = useState(false);
  const [isNarrowLayout, setIsNarrowLayout] = useState(() => (
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth < 820 : false
  ));
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncLayout = () => {
      if (Number.isFinite(window.innerWidth)) {
        setIsNarrowLayout(window.innerWidth < 820);
      }
    };
    const visualViewport = window.visualViewport;
    window.addEventListener('resize', syncLayout);
    visualViewport?.addEventListener('resize', syncLayout);
    syncLayout();
    return () => {
      window.removeEventListener('resize', syncLayout);
      visualViewport?.removeEventListener('resize', syncLayout);
    };
  }, []);
  const [isAddTaskModalVisible, setIsAddTaskModalVisible] = useState(false);
  const [isSavingTask, setIsSavingTask] = useState(false);
  const [isCarryingOver, setIsCarryingOver] = useState(false);
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const isSavingTaskRef = useRef(false);
  const isCarryingOverRef = useRef(false);
  const pendingTaskIdsRef = useRef<Set<string>>(new Set());
  const fetchRequestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const isAddTaskOpenRef = useRef(isAddTaskModalVisible);
  isAddTaskOpenRef.current = isAddTaskModalVisible;
  const [addTaskForm] = Form.useForm();
  const watchedAddTaskTimeRange = Form.useWatch('timeRange', addTaskForm) as [dayjs.Dayjs | null, dayjs.Dayjs | null] | undefined;
  const titleInputRef = useRef<HTMLInputElement>(null);
  const poolScrollbar = useTransientScrollbar();
  const tomorrowScrollbar = useTransientScrollbar();
  const { currentTheme } = useTheme();
  const hasExplicitTargetDate = Boolean(parseStrictDateInput(targetDate));
  const [settingsFetched, setSettingsFetched] = useState(hasExplicitTargetDate);
  const [settingsLoaded, setSettingsLoaded] = useState(hasExplicitTargetDate);
  const isWaitingForSettings = !hasExplicitTargetDate && !settingsLoaded;
  const logicalToday = useLogicalToday(dayStartHour);

  useEffect(() => {
    if (settingsFetched) {
      setSettingsLoaded(true);
    }
  }, [settingsFetched, dayStartHour, logicalToday]);
  
  const tomorrow = useMemo(() => {
    const parsedTarget = parseStrictDateInput(targetDate);
    if (parsedTarget) {
      return parsedTarget.format('YYYY-MM-DD');
    }
    return dayjs(logicalToday).add(1, 'day').format('YYYY-MM-DD');
  }, [logicalToday, targetDate]);

  const planAnchorDate = useMemo(
    () => dayjs(tomorrow).subtract(1, 'day').format('YYYY-MM-DD'),
    [tomorrow],
  );

  const messageRef = useRef(message);
  messageRef.current = message;

  const fetchTasks = useCallback(async () => {
    const requestId = ++fetchRequestIdRef.current;
    try {
      const dbData = await getDB();
      if (requestId !== fetchRequestIdRef.current) {
        return;
      }
      if (dbData) {
        hasLoadedOnceRef.current = true;
        setTasks(dbData.tasks ?? []);
        setTaskOccurrences(dbData.taskOccurrences ?? []);
        setDayStartHour(dbData.settings?.schedule?.dayStartHour ?? 0);
        setStartOfWeek(dbData.settings?.schedule?.startOfWeek === 0 ? 0 : 1);
      }
    } catch (error) {
      if (requestId !== fetchRequestIdRef.current) {
        return;
      }
      console.error('Failed to fetch tomorrow planning tasks:', error);
      messageRef.current.error?.('加载任务失败，请重试');
    } finally {
      if (requestId === fetchRequestIdRef.current && isVisibleRef.current) {
        setSettingsFetched(true);
      }
    }
  }, []);

  useEffect(() => {
    if (visible) {
      void fetchTasks();
    } else {
      fetchRequestIdRef.current += 1;
      hasLoadedOnceRef.current = false;
      addTaskDiscardConfirmRef.current?.destroy();
      addTaskDiscardConfirmRef.current = null;
      addTaskDirtyRef.current = false;
      setIsAddTaskModalVisible(false);
      isAddTaskOpenRef.current = false;
      addTaskForm.resetFields();
      setSettingsFetched(hasExplicitTargetDate);
      setSettingsLoaded(hasExplicitTargetDate);
    }
  }, [addTaskForm, fetchTasks, hasExplicitTargetDate, visible]);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'tasks') {
        if (Array.isArray(detail.value)) {
          fetchRequestIdRef.current += 1;
          setTasks(detail.value as Task[]);
          if (!hasLoadedOnceRef.current) {
            void fetchTasks();
          }
        } else {
          void fetchTasks();
        }
        return;
      }
      if (detail.key === 'taskOccurrences') {
        if (Array.isArray(detail.value)) {
          fetchRequestIdRef.current += 1;
          setTaskOccurrences(detail.value as NonNullable<DBData['taskOccurrences']>);
          if (!hasLoadedOnceRef.current) {
            void fetchTasks();
          }
        } else {
          void fetchTasks();
        }
        return;
      }
      if (detail.key === 'settings') {
        if (detail.value && typeof detail.value === 'object' && !Array.isArray(detail.value)) {
          fetchRequestIdRef.current += 1;
          const nextSettings = detail.value as DBData['settings'];
          setDayStartHour(nextSettings?.schedule?.dayStartHour ?? 0);
          setStartOfWeek(nextSettings?.schedule?.startOfWeek === 0 ? 0 : 1);
          if (!hasLoadedOnceRef.current) {
            void fetchTasks();
          }
        } else {
          void fetchTasks();
        }
        return;
      }
      if (detail.key === 'all') {
        void fetchTasks();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
  }, [fetchTasks, visible]);

  useEffect(() => () => {
    fetchRequestIdRef.current += 1;
    addTaskDiscardConfirmRef.current?.destroy();
    addTaskDiscardConfirmRef.current = null;
  }, []);

  useEffect(() => {
    if (isAddTaskModalVisible) {
      const timer = window.setTimeout(() => {
        titleInputRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isAddTaskModalVisible]);

  const { poolTasks, editableTomorrowTasks, readonlyTomorrowTasks, tomorrowCount, todayUnfinishedTasks } = useMemo(() => {
    const unifiedTomorrow = getTomorrowPlanTasks({ tasks, taskOccurrences }, planAnchorDate, { startOfWeek });
    const unifiedTomorrowIds = new Set(unifiedTomorrow.map((task) => task.id));
    const editableList: Task[] = [];
    const readonlyList: Task[] = [];

    unifiedTomorrow.forEach((task) => {
      if (task.occurrenceMeta || isMultiDayRangeTask(task)) {
        readonlyList.push(task);
      } else {
        editableList.push(task);
      }
    });

    const pool: Task[] = [];
    const carryCandidates: Task[] = [];
    tasks.forEach((task) => {
      if (
        task.deletedAt
        || task.archived
        || isProjectTask(task)
        || task.dateMode === 'recurring'
        || isMultiDayRangeTask(task)
        || task.status === 'completed'
      ) {
        return;
      }

      if (!unifiedTomorrowIds.has(task.id)) {
        pool.push(task);
        if (isRegularTaskVisibleOnDate(task, planAnchorDate)) {
          carryCandidates.push(task);
        }
      }
    });

    return {
      poolTasks: pool,
      editableTomorrowTasks: editableList,
      readonlyTomorrowTasks: readonlyList,
      tomorrowCount: unifiedTomorrow.length,
      todayUnfinishedTasks: carryCandidates,
    };
  }, [planAnchorDate, startOfWeek, taskOccurrences, tasks]);

  const handleCarryOverTodayUnfinished = async () => {
    if (isCarryingOverRef.current || isCarryingOver || isWaitingForSettings || todayUnfinishedTasks.length === 0) {
      return;
    }
    const candidates = [...todayUnfinishedTasks];
    isCarryingOverRef.current = true;
    setIsCarryingOver(true);
    candidates.forEach((task) => pendingTaskIdsRef.current.add(task.id));
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    let movedCount = 0;
    let latestTasks: Task[] | null = null;
    try {
      for (const task of candidates) {
        try {
          const commandResult = task.dateMode === 'range' && !isMultiDayRangeTask(task)
            ? await patchTask(task.id, (latest) => ({
              ...latest,
              dateMode: 'single',
              planDate: tomorrow,
              startDate: tomorrow,
              endDate: undefined,
            }))
            : await setTaskPlanDate(task.id, tomorrow);
          if (commandResult.tasks) {
            latestTasks = commandResult.tasks;
          }
          if (commandResult.changed !== false) {
            movedCount += 1;
          }
        } catch (error) {
          console.error('Failed to carry over task to tomorrow:', task.id, error);
        } finally {
          pendingTaskIdsRef.current.delete(task.id);
        }
      }
      if (latestTasks) {
        fetchRequestIdRef.current += 1;
        setTasks(latestTasks);
      }
      if (movedCount === candidates.length) {
        message.success(`已顺延 ${movedCount} 项今日未完成计划到明天`);
      } else if (movedCount > 0) {
        message.warning(`已顺延 ${movedCount}/${candidates.length} 项，其余请稍后重试`);
      } else {
        message.error('顺延失败，请重试');
      }
    } finally {
      isCarryingOverRef.current = false;
      setIsCarryingOver(false);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  };

  const handleDragEnd = async (result: DropResult) => {
    const { source, destination, draggableId } = result;

    if (!destination) return;

    if (source.droppableId === destination.droppableId || isWaitingForSettings) {
      return;
    }

    const task = tasks.find(t => t.id === draggableId);
    if (!task || task.occurrenceMeta || task.dateMode === 'recurring' || isMultiDayRangeTask(task)) return;
    if (pendingTaskIdsRef.current.has(draggableId)) return;

    const nextPlanDate = destination.droppableId === 'tomorrow' ? tomorrow : undefined;
    pendingTaskIdsRef.current.add(draggableId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    try {
      const commandResult = task.dateMode === 'range' && !isMultiDayRangeTask(task)
        ? await patchTask(draggableId, (latest) => ({
          ...latest,
          dateMode: 'single',
          planDate: nextPlanDate,
          startDate: nextPlanDate,
          endDate: undefined,
        }))
        : await setTaskPlanDate(draggableId, nextPlanDate);
      fetchRequestIdRef.current += 1;
      setTasks((prev) => commandResult.tasks ?? prev);
    } catch (error) {
      console.error('Failed to move task in tomorrow planning:', error);
      message.error?.('更新计划失败，请重试');
    } finally {
      pendingTaskIdsRef.current.delete(draggableId);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  };

  const handleAddTask = async () => {
    if (!isAddTaskOpenRef.current || isSavingTaskRef.current || isWaitingForSettings) return;
    isSavingTaskRef.current = true;
    setIsSavingTask(true);

    let values: {
      title: string;
      description?: string;
      status: Task['status'];
      scene?: Task['scene'];
      quadrant?: Task['quadrant'];
      color?: string;
      timeRange?: [dayjs.Dayjs | null, dayjs.Dayjs | null];
    };
    try {
      values = await addTaskForm.validateFields();
    } catch {
      isSavingTaskRef.current = false;
      setIsSavingTask(false);
      return;
    }

    const trimmedTitle = values.title.trim();
    if (!trimmedTitle) {
      isSavingTaskRef.current = false;
      setIsSavingTask(false);
      return;
    }

    try {
      let startTime: string | undefined;
      let endTime: string | undefined;

      if (values.timeRange?.[0] && values.timeRange?.[1]) {
        startTime = values.timeRange[0].format('HH:mm');
        endTime = values.timeRange[1].format('HH:mm');
      }

      const nowIso = new Date().toISOString();
      const newTask: Task = {
        id: uuidv4(),
        title: trimmedTitle,
        description: values.description?.trim() || undefined,
        status: values.status,
        scene: values.scene,
        quadrant: values.quadrant,
        isDailyPlan: true,
        dateMode: 'single',
        startDate: tomorrow,
        planDate: tomorrow,
        startTime,
        endTime,
        timeSpent: 0,
        color: values.color,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const saveResult = await saveTask(newTask);
      fetchRequestIdRef.current += 1;
      setTasks((prev) => saveResult.tasks ?? [...prev, saveResult.task]);

      addTaskDirtyRef.current = false;
      isAddTaskOpenRef.current = false;
      setIsAddTaskModalVisible(false);
      addTaskForm.resetFields();
      message.success?.('任务添加成功');
    } catch (error) {
      console.error('Failed to save tomorrow task:', error);
      message.error?.('保存任务失败，请重试');
    } finally {
      isSavingTaskRef.current = false;
      setIsSavingTask(false);
    }
  };

  const handleRemoveFromPlan = async (taskId: string) => {
    if (pendingTaskIdsRef.current.has(taskId)) return;
    pendingTaskIdsRef.current.add(taskId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    try {
      const targetTask = tasks.find((t) => t.id === taskId);
      const commandResult = targetTask && targetTask.dateMode === 'range' && !isMultiDayRangeTask(targetTask)
        ? await patchTask(taskId, (latest) => ({
          ...latest,
          dateMode: 'single',
          planDate: undefined,
          startDate: undefined,
          endDate: undefined,
        }))
        : await setTaskPlanDate(taskId, undefined);
      fetchRequestIdRef.current += 1;
      setTasks((prev) => commandResult.tasks ?? prev);
    } catch (error) {
      console.error('Failed to remove task from tomorrow plan:', error);
      message.error?.('移出明日计划失败，请重试');
    } finally {
      pendingTaskIdsRef.current.delete(taskId);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  };

  const handleAddToPlan = async (taskId: string) => {
    if (isWaitingForSettings || pendingTaskIdsRef.current.has(taskId)) return;
    pendingTaskIdsRef.current.add(taskId);
    setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    try {
      const targetTask = tasks.find((t) => t.id === taskId);
      const commandResult = targetTask && targetTask.dateMode === 'range' && !isMultiDayRangeTask(targetTask)
        ? await patchTask(taskId, (latest) => ({
          ...latest,
          dateMode: 'single',
          planDate: tomorrow,
          startDate: tomorrow,
          endDate: undefined,
        }))
        : await setTaskPlanDate(taskId, tomorrow);
      fetchRequestIdRef.current += 1;
      setTasks((prev) => commandResult.tasks ?? prev);
    } catch (error) {
      console.error('Failed to add task to tomorrow plan:', error);
      message.error?.('添加到明日计划失败，请重试');
    } finally {
      pendingTaskIdsRef.current.delete(taskId);
      setPendingTaskIds(new Set(pendingTaskIdsRef.current));
    }
  };

    // 任务颜色预设属于用户可选调色板，保留固定色值，不随主题令牌切换。
    const PRESET_COLORS = [
        { color: '#64748b', name: '晨雾灰' },
        { color: '#faad14', name: '朝阳黄' },
        { color: '#10b981', name: '翠叶绿' },
        { color: '#0EA5E9', name: '晴空蓝' },
        { color: '#722ed1', name: '暮光紫' },
        { color: '#374151', name: '石墨灰' },
        { color: '#f5222d', name: '玫瑰红' },
        { color: '#eb2f96', name: '蔷薇粉' },
        { color: '#13c2c2', name: '碧海青' },
        { color: '#fa8c16', name: '落日橙' },
    ];
    const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
    const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };

  const renderPoolTaskCard = (
    task: Task,
    provided: DraggableProvided,
    snapshot: DraggableStateSnapshot,
  ) => (
    <div
      ref={provided.innerRef}
      {...provided.draggableProps}
      {...provided.dragHandleProps}
      style={{
        marginBottom: 8,
        padding: '10px 12px',
        border: '1px solid var(--lm-ds-border-separator)',
        borderRadius: 8,
        cursor: snapshot.isDragging ? 'grabbing' : 'grab',
        boxShadow: snapshot.isDragging ? 'var(--lm-ds-shadow-overlay)' : 'var(--lm-ds-shadow-comp-sm)',
        opacity: snapshot.isDragging ? 0.94 : 1,
        background: 'var(--lm-ds-bg-secondary)',
        ...provided.draggableProps.style,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span
          title={task.title}
          style={{
            color: 'var(--lm-ds-label-primary)',
            minWidth: 0,
            flex: 1,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {task.title}
        </span>
        <DSGhostButton
          size="sm"
          iconOnly
          icon="plus"
          style={{ flexShrink: 0 }}
          aria-label={`添加 ${task.title} 到明日计划`}
          data-testid={`tomorrow-plan-add-${task.id}`}
          loading={pendingTaskIds.has(task.id)}
          disabled={pendingTaskIds.has(task.id)}
          onClick={() => { void handleAddToPlan(task.id); }}
        />
      </div>
    </div>
  );

  const renderTomorrowTaskCard = (
    task: Task,
    provided: DraggableProvided,
    snapshot: DraggableStateSnapshot,
  ) => {
    const timeLabel = formatTaskTimeLabel(task.startTime, task.endTime);
    return (
      <div
        ref={provided.innerRef}
        {...provided.draggableProps}
        {...provided.dragHandleProps}
        style={{
          marginBottom: 8,
          padding: '10px 12px',
          border: '1px solid var(--lm-ds-border-separator)',
          borderRadius: 8,
          cursor: snapshot.isDragging ? 'grabbing' : 'grab',
          borderLeft: '3px solid var(--lm-ds-theme-base)',
          boxShadow: snapshot.isDragging ? 'var(--lm-ds-shadow-overlay)' : 'var(--lm-ds-shadow-comp-sm)',
          opacity: snapshot.isDragging ? 0.94 : 1,
          background: 'var(--lm-ds-bg-secondary)',
          ...provided.draggableProps.style,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            <FigmaIcon name="drag" size={14} style={{ color: 'var(--lm-ds-label-tertiary)', flexShrink: 0 }} />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
              <span
                title={task.title}
                style={{
                  color: 'var(--lm-ds-label-primary)',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {task.title}
              </span>
              {timeLabel && (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--lm-ds-label-secondary)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {timeLabel}
                </span>
              )}
            </div>
          </div>
          <DSGhostButton
            size="sm"
            iconOnly
            intent="danger"
            icon="trash"
            style={{ flexShrink: 0 }}
            aria-label={`从明日计划移除 ${task.title}`}
            data-testid={`tomorrow-plan-remove-${task.id}`}
            loading={pendingTaskIds.has(task.id)}
            disabled={pendingTaskIds.has(task.id)}
            onClick={() => { void handleRemoveFromPlan(task.id); }}
          />
        </div>
      </div>
    );
  };

  const renderReadonlyTomorrowTaskCard = (task: Task) => {
    const timeLabel = formatTaskTimeLabel(task.startTime, task.endTime);
    const isRecurring = Boolean(task.occurrenceMeta);
    const badgeLabel = isRecurring ? '重复任务' : '跨天任务';
    const badgeColor: DSTagColor = isRecurring ? 'purple' : 'blue';
    return (
      <div
        key={task.id}
        data-testid={`tomorrow-plan-readonly-${task.id}`}
        style={{
          marginBottom: 8,
          padding: '10px 12px',
          border: '1px dashed var(--lm-ds-border-separator)',
          borderRadius: 8,
          borderLeft: '3px solid var(--lm-ds-label-tertiary)',
          background: 'var(--lm-ds-bg-tertiary)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <span
              title={task.title}
              style={{
                color: 'var(--lm-ds-label-primary)',
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {task.title}
            </span>
            {timeLabel && (
              <span
                style={{
                  fontSize: 12,
                  color: 'var(--lm-ds-label-secondary)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {timeLabel}
              </span>
            )}
          </div>
          <DSTag color={badgeColor} size="sm" style={{ flexShrink: 0 }}>
            {badgeLabel}
          </DSTag>
        </div>
      </div>
    );
  };

  const hasPendingMutation = pendingTaskIds.size > 0 || isSavingTask || isCarryingOver;

  return (
    <>
        <PaperModal
        title={isWaitingForSettings ? '明日计划' : `明日计划 (${tomorrow})`}
        open={visible}
        subtitle="整理明天任务池与计划"
        closeDisabled={hasPendingMutation}
        onBeforeClose={() => pendingTaskIdsRef.current.size === 0 && !isSavingTaskRef.current && !isCarryingOverRef.current}
        onClose={onCancel}
        kind="detail"
        size="wide"
        footer={(
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <DSButton
                key="carry"
                intent="solid"
                mode="outlined"
                icon="refresh"
                loading={isCarryingOver}
                disabled={isWaitingForSettings || hasPendingMutation || todayUnfinishedTasks.length === 0}
                data-testid="tomorrow-plan-carry-btn"
                onClick={() => { void handleCarryOverTodayUnfinished(); }}
              >
                {todayUnfinishedTasks.length > 0
                  ? `顺延今日未完成 (${todayUnfinishedTasks.length})`
                  : '顺延今日未完成'}
              </DSButton>
              {onOpenTaskManager ? (
                <DSButton
                  key="go-tm"
                  intent="solid"
                  mode="secondary"
                  icon="external-link"
                  disabled={hasPendingMutation}
                  data-testid="tomorrow-plan-go-tm"
                  onClick={() => {
                    if (hasPendingMutation) return;
                    onCancel();
                    onOpenTaskManager();
                  }}
                >
                  去任务管理页
                </DSButton>
              ) : null}
            </div>
            <DSButton
              key="close"
              intent="themed"
              mode="primary"
              loading={pendingTaskIds.size > 0}
              disabled={hasPendingMutation}
              onClick={() => {
                if (pendingTaskIdsRef.current.size > 0 || isSavingTaskRef.current || isCarryingOverRef.current) return;
                onSuccess();
              }}
            >
              完成计划
            </DSButton>
          </div>
        )}
        width={showTaskPool ? 900 : 500}
        fixedFooter
        closeLabel="关闭明日计划"
        dataTestId="tomorrow-planning-paper-modal"
        >
        <div
          style={{
            height: 'min(60dvh, calc(100dvh - 200px))',
            overflow: 'hidden',
            border: '1px solid var(--lm-paper-line, var(--lm-ds-border-separator))',
            borderRadius: 10,
          }}
        >
        <DragDropContext onDragEnd={handleDragEnd}>
            <div style={{ display: 'flex', flexDirection: showTaskPool && isNarrowLayout ? 'column' : 'row', height: '100%' }}>
                {/* Left Column: Task Pool */}
                {showTaskPool && (
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: 0,
                        borderRight: isNarrowLayout ? 'none' : '1px solid var(--lm-ds-border-separator)',
                        borderBottom: isNarrowLayout ? '1px solid var(--lm-ds-border-separator)' : 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        background: 'var(--lm-ds-bg-tertiary)',
                      }}
                    >
                        <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 600, color: 'var(--lm-ds-label-primary)', fontVariantNumeric: 'tabular-nums' }}>任务池 ({poolTasks.length})</span>
                            <DSGhostButton size="sm" onClick={() => setShowTaskPool(false)}>收起</DSGhostButton>
                        </div>
                        <div
                          className={poolScrollbar.scrollbarClassName}
                          onScroll={poolScrollbar.handleScroll}
                          style={{ flex: 1, overflowY: 'auto', padding: 12 }}
                        >
                            <Droppable
                              droppableId="pool"
                              getContainerForClone={() => document.body}
                              renderClone={(provided, snapshot, rubric) => {
                                const task = poolTasks[rubric.source.index];
                                return task ? renderPoolTaskCard(task, provided, snapshot) : <div ref={provided.innerRef} {...provided.draggableProps} {...provided.dragHandleProps} />;
                              }}
                            >
                                {(provided, snapshot) => (
                                    <div 
                                        ref={provided.innerRef} 
                                        {...provided.droppableProps} 
                                        style={{ 
                                            minHeight: '100%',
                                            background: snapshot.isDraggingOver ? 'var(--lm-ds-fill-1)' : 'transparent',
                                            transition: 'background 0.2s',
                                            borderRadius: 8
                                        }}
                                    >
                                        {poolTasks.map((task, index) => (
                                            <Draggable key={task.id} draggableId={task.id} index={index}>
                                                {(dragProvided, dragSnapshot) => renderPoolTaskCard(task, dragProvided, dragSnapshot)}
                                            </Draggable>
                                        ))}
                                        {provided.placeholder}
                                        {poolTasks.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无待办任务" />}
                                    </div>
                                )}
                            </Droppable>
                        </div>
                    </div>
                )}

                {/* Right Column: Tomorrow Plan */}
                <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--lm-ds-bg-secondary)' }}>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, color: 'var(--lm-ds-theme-on-bg)', fontVariantNumeric: 'tabular-nums' }}>
                          {isWaitingForSettings ? '明日计划' : `明日计划 (${tomorrowCount})`}
                        </span>
                        {!showTaskPool && (
                            <DSButton intent="solid" mode="outlined" size="sm" data-testid="tomorrow-plan-open-pool" icon="list-unordered" onClick={() => setShowTaskPool(true)}>
                                打开任务池
                            </DSButton>
                        )}
                    </div>
                    
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--lm-ds-border-separator)' }}>
                        <DSButton
                            intent="themed"
                            mode="primary"
                            icon="plus"
                            style={{ width: '100%' }}
                            onClick={() => {
                                addTaskDirtyRef.current = false;
                                setIsAddTaskModalVisible(true);
                            }}
                        >
                            添加新任务
                        </DSButton>
                    </div>

                    <div
                      className={tomorrowScrollbar.scrollbarClassName}
                      onScroll={tomorrowScrollbar.handleScroll}
                      style={{ flex: 1, overflowY: 'auto', padding: 12 }}
                    >
                        {isWaitingForSettings ? (
                          <div
                            data-testid="tomorrow-plan-loading"
                            style={{ textAlign: 'center', padding: '40px 0', color: 'var(--lm-ds-label-tertiary)' }}
                          >
                            正在加载计划…
                          </div>
                        ) : (
                        <Droppable
                          droppableId="tomorrow"
                          getContainerForClone={() => document.body}
                          renderClone={(provided, snapshot, rubric) => {
                            const task = editableTomorrowTasks[rubric.source.index];
                            return task ? renderTomorrowTaskCard(task, provided, snapshot) : <div ref={provided.innerRef} {...provided.draggableProps} {...provided.dragHandleProps} />;
                          }}
                        >
                            {(provided, snapshot) => (
                                <div 
                                    ref={provided.innerRef} 
                                    {...provided.droppableProps} 
                                    style={{ 
                                        minHeight: '100%',
                                        background: snapshot.isDraggingOver ? 'var(--lm-ds-fill-1)' : 'transparent',
                                        transition: 'background 0.2s',
                                        borderRadius: 8
                                    }}
                                >
                                    {editableTomorrowTasks.map((task, index) => (
                                        <Draggable key={task.id} draggableId={task.id} index={index}>
                                            {(dragProvided, dragSnapshot) => renderTomorrowTaskCard(task, dragProvided, dragSnapshot)}
                                        </Draggable>
                                    ))}
                                    {provided.placeholder}
                                    {readonlyTomorrowTasks.length > 0 && (
                                      <div style={{ marginTop: editableTomorrowTasks.length > 0 ? 12 : 0 }}>
                                        {readonlyTomorrowTasks.map(renderReadonlyTomorrowTaskCard)}
                                      </div>
                                    )}
                                    {tomorrowCount === 0 && (
                                        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--lm-ds-label-tertiary)' }}>
                                            <p>明日暂无计划</p>
                                            <p style={{ fontSize: 12 }}>从任务池拖拽或直接添加</p>
                                        </div>
                                    )}
                                </div>
                            )}
                        </Droppable>
                        )}
                    </div>
                </div>
            </div>
        </DragDropContext>
        </div>
        </PaperModal>

        <PaperModal
            title="添加新任务"
            open={isAddTaskModalVisible}
            subtitle={isWaitingForSettings ? undefined : tomorrow}
            closeDisabled={isSavingTask}
            onBeforeClose={() => {
                if (isSavingTaskRef.current) return false;
                if (!addTaskDirtyRef.current && !addTaskForm.isFieldsTouched()) {
                    return true;
                }
                if (!addTaskDiscardConfirmRef.current) {
                    addTaskDiscardConfirmRef.current = modal.confirm({
                        title: '尚未保存新任务，是否直接关闭？',
                        content: '关闭后将丢失已填写的新任务内容。',
                        okText: '直接关闭',
                        cancelText: '继续编辑',
                        okType: 'danger',
                        onOk: () => {
                            addTaskDiscardConfirmRef.current = null;
                            addTaskDirtyRef.current = false;
                            isAddTaskOpenRef.current = false;
                            setIsAddTaskModalVisible(false);
                            addTaskForm.resetFields();
                        },
                        onCancel: () => {
                            addTaskDiscardConfirmRef.current = null;
                        },
                    });
                }
                return false;
            }}
            onClose={() => {
                if (isSavingTaskRef.current) return;
                addTaskDirtyRef.current = false;
                isAddTaskOpenRef.current = false;
                setIsAddTaskModalVisible(false);
                addTaskForm.resetFields();
            }}
            kind="form"
            size="standard"
            fixedFooter
            destroyOnHidden
            closeLabel="关闭添加新任务"
            dataTestId="tomorrow-add-task-paper-modal"
            stackLevel={2}
            footer={[
                <DSButton
                    key="cancel"
                    intent="solid"
                    mode="secondary"
                    disabled={isSavingTask}
                    onClick={() => {
                        if (isSavingTaskRef.current) return;
                        if (!addTaskDirtyRef.current && !addTaskForm.isFieldsTouched()) {
                            isAddTaskOpenRef.current = false;
                            setIsAddTaskModalVisible(false);
                            addTaskForm.resetFields();
                            return;
                        }
                        if (!addTaskDiscardConfirmRef.current) {
                            addTaskDiscardConfirmRef.current = modal.confirm({
                                title: '尚未保存新任务，是否直接关闭？',
                                content: '关闭后将丢失已填写的新任务内容。',
                                okText: '直接关闭',
                                cancelText: '继续编辑',
                                okType: 'danger',
                                onOk: () => {
                                    addTaskDiscardConfirmRef.current = null;
                                    addTaskDirtyRef.current = false;
                                    isAddTaskOpenRef.current = false;
                                    setIsAddTaskModalVisible(false);
                                    addTaskForm.resetFields();
                                },
                                onCancel: () => {
                                    addTaskDiscardConfirmRef.current = null;
                                },
                            });
                        }
                    }}
                >
                    取消
                </DSButton>,
                <DSButton
                    key="submit"
                    intent="themed"
                    mode="primary"
                    loading={isSavingTask}
                    disabled={isSavingTask}
                    onClick={() => { void handleAddTask(); }}
                >
                    保存
                </DSButton>,
            ]}
        >
            <Form form={addTaskForm} layout="vertical" className="paper-form-stack tomorrow-add-task-paper-form" onValuesChange={() => { addTaskDirtyRef.current = true; }} initialValues={{ status: 'todo', color: getDefaultTaskColorForTheme(currentTheme) }}>
                <section className="paper-section-card">
                <div className="paper-form-row">
                    <Form.Item name="title" label="任务名称" rules={[{ required: true, whitespace: true, message: '请输入任务名称' }]} style={{ flex: '1 1 180px', minWidth: 0 }}>
                        <DSInput
                          ref={titleInputRef}
                          placeholder="请输入任务名称"
                          autoFocus
                          disabled={isSavingTask}
                          onPressEnter={(e) => {
                            if (isImeComposingEvent(e)) return;
                            void handleAddTask();
                          }}
                        />
                    </Form.Item>
                    <Form.Item name="color" label="颜色" style={{ flex: '0 0 120px' }}>
                        <Select style={{ width: 120 }} popupMatchSelectWidth={false} classNames={selectClassNames}>
                            {PRESET_COLORS.map(({ color, name }) => (
                                <Option key={color} value={color}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <div style={{ width: 16, height: 16, borderRadius: 4, background: color }} />
                                        <span style={{ color: 'var(--lm-ds-label-primary)' }}>{name}</span>
                                    </div>
                                </Option>
                            ))}
                        </Select>
                    </Form.Item>
                </div>
                </section>
                <section className="paper-section-card">
                <Form.Item name="status" label="任务状态" rules={[{ required: true, message: '请选择任务状态' }]}>
                    <Select classNames={selectClassNames}>
                        {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                            <Option key={key} value={key}>
                                <span style={{ color: 'var(--lm-ds-label-primary)' }}>
                                    <IconLabel name={iconName} label={label} size={14} />
                                </span>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>

                <Form.Item name="scene" label="场景分类">
                    <Select placeholder="选择任务场景" allowClear classNames={selectClassNames}>
                        {Object.entries(TASK_SCENES).map(([key, { label, iconName }]) => (
                            <Option key={key} value={key}>
                                <Space>
                                    <DSTag
                                        variant="plain"
                                        color={getTaskSceneDSTagColor(key as TaskScene)}
                                        style={{ color: getTaskSceneTextColor(key as TaskScene) }}
                                    >
                                        <IconLabel name={iconName} label={label} size={14} />
                                    </DSTag>
                                </Space>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>

                <Form.Item name="quadrant" label="四象限/优先级" initialValue="q2">
                    <Select placeholder="选择优先级" allowClear classNames={selectClassNames}>
                        {Object.entries(TASK_QUADRANTS).map(([key, { label, iconName, desc }]) => (
                            <Option key={key} value={key}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Space>
                                        <IconLabel name={iconName} label={label} size={14} iconStyle={{ filter: 'none' }} />
                                    </Space>
                                    <span style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)' }}>{desc}</span>
                                </div>
                            </Option>
                        ))}
                    </Select>
                </Form.Item>

                <Form.Item
                    name="timeRange"
                    label="任务时间"
                    rules={[
                        {
                            validator: async (_, value?: [dayjs.Dayjs | null, dayjs.Dayjs | null] | null) => {
                                if (!value || (!value[0] && !value[1])) {
                                    return Promise.resolve();
                                }
                                if (!value[0] || !value[1]) {
                                    return Promise.reject(new Error('请同时选择开始时间和结束时间'));
                                }
                                if (value[0].format('HH:mm') === value[1].format('HH:mm')) {
                                    return Promise.reject(new Error('结束时间不能与开始时间相同'));
                                }
                                return Promise.resolve();
                            },
                        },
                    ]}
                >
                    <RangePicker picker="time" format="HH:mm" order={false} allowEmpty={[true, true]} needConfirm={false} style={{ width: '100%' }} classNames={datePickerClassNames} />
                </Form.Item>
                {(() => {
                    const startStr = watchedAddTaskTimeRange?.[0]?.format('HH:mm');
                    const endStr = watchedAddTaskTimeRange?.[1]?.format('HH:mm');
                    if (!startStr || !endStr) return null;
                    const startParsed = parseHourMinute(startStr, { allow24: false });
                    const endParsed = parseHourMinute(endStr, { allow24: true });
                    if (!startParsed || !endParsed) return null;
                    const switchMinutes = normalizeDayStartHour(dayStartHour) * 60;
                    const isCrossDay =
                        endParsed.totalMinutes < startParsed.totalMinutes
                        || (switchMinutes > 0 && startParsed.totalMinutes < switchMinutes && endParsed.totalMinutes > switchMinutes);
                    return isCrossDay ? (
                        <div style={{ marginTop: -12, marginBottom: 12 }}>
                            <DSTag data-testid="tomorrow-plan-cross-day-badge">次日</DSTag>
                        </div>
                    ) : null;
                })()}
                <Form.Item name="description" label="任务描述">
                    <DSTextarea rows={4} placeholder="请输入任务描述" />
                </Form.Item>
                </section>
            </Form>
        </PaperModal>
    </>
  );
};

export default TomorrowPlanningModal;
