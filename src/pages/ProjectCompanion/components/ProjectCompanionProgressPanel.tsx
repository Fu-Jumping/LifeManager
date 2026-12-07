import React, { useCallback, useEffect, useState } from 'react';
import { App } from 'antd';
import type { DBData, ProgressRecord, Task } from '../../../types';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import TaskEditModal from '../../../components/TaskEditModal';
import ProgressTaskInfoModal from '../../../components/ProgressTaskInfoModal';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';
import ProjectQuickEditModal from './ProjectQuickEditModal';
import { PROJECT_COMPANION_CREATE_EVENT, useProjectCompanionToast } from '../pcToastContext';

interface ProjectCompanionProgressPanelProps {
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const ProjectCompanionProgressPanel: React.FC<ProjectCompanionProgressPanelProps> = ({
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
  const [viewingTask, setViewingTask] = useState<Task | null>(null);
  // 弹窗「单步步长」为组件态（不落库），下传行内步进器沿用。
  const [stepOverrides, setStepOverrides] = useState<Record<string, number>>({});

  const fetchData = useCallback(async () => {
    try {
      const db = await getDB();
      setTasks(db.tasks || []);
      setProgressRecords(db.progressRecords || []);
    } catch (error) {
      console.error('Failed to load project companion progress:', error);
      message.error('加载项目进度失败');
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;

      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        setTasks(detail.value as Task[]);
      }
      if (detail.key === 'progressRecords' && Array.isArray(detail.value)) {
        setProgressRecords(detail.value as ProgressRecord[]);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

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
    setQuickEditingTask(null);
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
        onView={setViewingTask}
        onCreateProject={() => {
          setQuickEditingTask(null);
          setIsQuickModalVisible(true);
        }}
        onEditProject={(task) => {
          setQuickEditingTask(task);
          setIsQuickModalVisible(true);
        }}
        stepOverrides={stepOverrides}
        railNode={railNode}
        railVisible={railVisible}
        progressSource="manager"
      />

      <ProjectQuickEditModal
        open={isQuickModalVisible}
        task={quickEditingTask}
        onClose={closeQuickModal}
        onSaved={(step) => {
          const editedId = quickEditingTask?.id;
          if (editedId) setStepOverrides((previous) => ({ ...previous, [editedId]: step }));
          showPcToast(quickEditingTask ? '已更新项目' : '已创建项目');
          closeQuickModal();
          void fetchData();
        }}
        onDeleted={() => {
          showPcToast(`已删除「${quickEditingTask?.title || ''}」`);
          closeQuickModal();
          void fetchData();
        }}
      />

      {isTaskEditModalVisible ? (
        <TaskEditModal
          visible={isTaskEditModalVisible}
          task={editingTask}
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
          onClose={() => setViewingTask(null)}
          onEdit={(task) => {
            setViewingTask(null);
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
