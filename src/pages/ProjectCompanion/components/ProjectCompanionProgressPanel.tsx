import React, { useCallback, useEffect, useState } from 'react';
import { App } from 'antd';
import type { DBData, ProgressRecord, Task } from '../../../types';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import TaskEditModal from '../../../components/TaskEditModal';
import ProgressTaskInfoModal from '../../../components/ProgressTaskInfoModal';
import ProjectCompanionProgressView from './ProjectCompanionProgressView';

const ProjectCompanionProgressPanel: React.FC = () => {
  const { message } = App.useApp();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [progressRecords, setProgressRecords] = useState<ProgressRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [viewingTask, setViewingTask] = useState<Task | null>(null);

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

  const handleTaskRefresh = () => {
    void fetchData();
  };

  const closeEditor = () => {
    setIsTaskEditModalVisible(false);
    setEditingTask(null);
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
          setEditingTask(null);
          setIsTaskEditModalVisible(true);
        }}
        progressSource="manager"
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
