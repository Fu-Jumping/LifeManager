import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { App } from 'antd';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../../types';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { formatLogicalDate, normalizeDayStartHour } from '../../../utils/logicalDate';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import TaskEditModal from '../../../components/TaskEditModal';
import ProgressTaskInfoModal from '../../../components/ProgressTaskInfoModal';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';
import ProjectQuickEditModal from './ProjectQuickEditModal';
import { PROJECT_COMPANION_CREATE_EVENT, useProjectCompanionToast } from '../pcToastContext';

interface ProjectCompanionProgressPanelProps {
  active?: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const ProjectCompanionProgressPanel: React.FC<ProjectCompanionProgressPanelProps> = ({
  active = true,
  railNode = null,
  railVisible = false,
}) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [progressRecords, setProgressRecords] = useState<ProgressRecord[]>([]);
  const [loading, setLoading] = useState(true);
  // 原型紧凑弹窗（顶栏新建 / 行内编辑）。
  const [isQuickModalVisible, setIsQuickModalVisible] = useState(false);
  const [quickEditingTask, setQuickEditingTask] = useState<Task | null>(null);
  // 完整任务表单（详情弹窗「编辑」进入，字段不裁剪）。
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [viewingTaskId, setViewingTaskId] = useState<string | null>(null);
  const [dayStartHour, setDayStartHour] = useState<number>(0);
  const hookLogicalToday = useLogicalToday(dayStartHour, { enabled: active });
  const [activationToday, setActivationToday] = useState<{ hour: number; base: string; date: string } | null>(null);
  const prevActiveRef = React.useRef(active);
  useEffect(() => {
    if (active && !prevActiveRef.current) {
      const fresh = formatLogicalDate(undefined, dayStartHour);
      if (fresh !== hookLogicalToday) {
        setActivationToday({ hour: dayStartHour, base: hookLogicalToday, date: fresh });
      }
    }
    prevActiveRef.current = active;
  }, [active, dayStartHour, hookLogicalToday]);
  const logicalToday = activationToday && activationToday.hour === dayStartHour && activationToday.base === hookLogicalToday
    ? activationToday.date
    : hookLogicalToday;
  // 弹窗「单步步长」为组件态（不落库），下传行内步进器沿用。
  const [stepOverrides, setStepOverrides] = useState<Record<string, number>>({});
  const [lastSavedStep, setLastSavedStep] = useState<{ taskId: string; step: number; seq: number } | null>(null);
  const dataEpochRef = React.useRef(0);
  const hasLoadedOnceRef = React.useRef(false);

  const viewingTask = useMemo(
    () => (viewingTaskId ? tasks.find((item) => item.id === viewingTaskId && !item.deletedAt) ?? null : null),
    [tasks, viewingTaskId],
  );

  const fetchData = useCallback(async () => {
    const epoch = ++dataEpochRef.current;
    try {
      const db = await getDB();
      if (epoch !== dataEpochRef.current) return;
      hasLoadedOnceRef.current = true;
      setTasks(db.tasks || []);
      setProgressRecords(db.progressRecords || []);
      setDayStartHour(normalizeDayStartHour(db.settings?.schedule?.dayStartHour));
    } catch (error) {
      if (epoch !== dataEpochRef.current) return;
      console.error('Failed to load project companion progress:', error);
      message.error('加载项目进度失败');
    } finally {
      if (epoch === dataEpochRef.current) {
        setLoading(false);
      }
    }
  }, [message]);

  useEffect(() => {
    void fetchData();
    return () => {
      dataEpochRef.current += 1;
    };
  }, [fetchData]);

  useEffect(() => {
    if (!hasLoadedOnceRef.current) return;
    if (quickEditingTask && !tasks.some((item) => item.id === quickEditingTask.id && !item.deletedAt)) {
      setQuickEditingTask(null);
      setIsQuickModalVisible(false);
    }
    if (editingTask && !tasks.some((item) => item.id === editingTask.id && !item.deletedAt)) {
      setEditingTask(null);
      setIsTaskEditModalVisible(false);
    }
  }, [editingTask, quickEditingTask, tasks]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      if (!detail?.key) return;

      if (detail.key === 'all') {
        dataEpochRef.current += 1;
        void fetchData();
        return;
      }
      if (detail.key === 'tasks') {
        dataEpochRef.current += 1;
        if (Array.isArray(detail.value)) {
          setTasks(detail.value as Task[]);
          if (!hasLoadedOnceRef.current) {
            void fetchData();
          }
        } else {
          void fetchData();
        }
        return;
      }
      if (detail.key === 'progressRecords') {
        dataEpochRef.current += 1;
        if (Array.isArray(detail.value)) {
          setProgressRecords(detail.value as ProgressRecord[]);
          if (!hasLoadedOnceRef.current) {
            void fetchData();
          }
        } else {
          void fetchData();
        }
        return;
      }
      if (detail.key === 'settings') {
        const isSettingsObj = Boolean(detail.value && typeof detail.value === 'object' && !Array.isArray(detail.value));
        dataEpochRef.current += 1;
        if (isSettingsObj || detail.value === null || detail.value === undefined) {
          const nextSettings = isSettingsObj ? (detail.value as AppSettings) : null;
          setDayStartHour(normalizeDayStartHour(nextSettings?.schedule?.dayStartHour));
          if (!hasLoadedOnceRef.current) {
            void fetchData();
          }
        } else {
          void fetchData();
        }
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, [fetchData]);

  // 顶栏「新建项目」请求：打开原型紧凑弹窗（原型 openPcModal('progress')，原型行 34146-34148）。
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { section?: string } | undefined;
      if (detail?.section === 'progress') {
        setQuickEditingTask(null);
        setIsQuickModalVisible(true);
      }
    };
    window.addEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
    return () => window.removeEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
  }, []);

  const handleTaskRefresh = () => {
    void fetchData();
  };

  const closeEditor = () => {
    setIsTaskEditModalVisible(false);
    setEditingTask(null);
  };

  const closeQuickModal = () => {
    setIsQuickModalVisible(false);
  };

  if (loading) {
    return (
      <div className="project-companion-panel__loading" data-testid="project-companion-progress-loading" data-material="paper">
        正在加载项目进度…
      </div>
    );
  }

  return (
    <>
      <ProjectCompanionProgressView
        tasks={tasks}
        progressRecords={progressRecords}
        onTaskRefresh={handleTaskRefresh}
        onView={(task) => setViewingTaskId(task.id)}
        onCreateProject={() => {
          setQuickEditingTask(null);
          setIsQuickModalVisible(true);
        }}
        onEditProject={(task) => {
          setQuickEditingTask(task);
          setIsQuickModalVisible(true);
        }}
        stepOverrides={stepOverrides}
        lastSavedStep={lastSavedStep}
        dayStartHour={dayStartHour}
        logicalTodayStr={logicalToday}
        active={active}
        railNode={railNode}
        railVisible={railVisible}
        progressSource="manager"
      />

      <ProjectQuickEditModal
        open={isQuickModalVisible}
        task={quickEditingTask}
        initialStep={quickEditingTask ? stepOverrides[quickEditingTask.id] : undefined}
        dayStartHour={dayStartHour}
        onClose={closeQuickModal}
        onSaved={(step, savedTaskId) => {
          const targetId = savedTaskId || quickEditingTask?.id;
          if (targetId) {
            setStepOverrides((previous) => ({ ...previous, [targetId]: step }));
            setLastSavedStep((previous) => ({
              taskId: targetId,
              step,
              seq: (previous?.seq ?? 0) + 1,
            }));
          }
          showPcToast(quickEditingTask ? '已更新项目' : '已创建项目');
          closeQuickModal();
          void fetchData();
        }}
        onDeleted={async (deletedTaskId) => {
          const deletedId = deletedTaskId || quickEditingTask?.id;
          const title = quickEditingTask?.title || '';
          if (deletedId) {
            setTasks((previous) => previous.filter((item) => item.id !== deletedId));
            if (viewingTaskId === deletedId) setViewingTaskId(null);
          }
          showPcToast(`已删除「${title}」`);
          closeQuickModal();
          await fetchData();
        }}
      />

      {isTaskEditModalVisible ? (
        <TaskEditModal
          visible={isTaskEditModalVisible}
          task={editingTask}
          initialDate={logicalToday}
          dayStartHour={dayStartHour}
          onCancel={closeEditor}
          onSuccess={() => {
            closeEditor();
            void fetchData();
          }}
        />
      ) : null}

      {viewingTask ? (
        <ProgressTaskInfoModal
          open
          task={viewingTask}
          todayDate={logicalToday}
          dayStartHour={dayStartHour}
          onClose={() => setViewingTaskId(null)}
          onEdit={(task) => {
            setViewingTaskId(null);
            setEditingTask(task);
            setIsTaskEditModalVisible(true);
          }}
          onChanged={handleTaskRefresh}
        />
      ) : null}
    </>
  );
};

export default ProjectCompanionProgressPanel;
