import React, { useCallback, useEffect, useState } from 'react';
import { App, Button, Empty } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { DBData, ProgressRecord, Task } from '../../../types';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { isProjectTask } from '../../../services/projectRules';
import TaskEditModal from '../../../components/TaskEditModal';
import ProgressTaskInfoModal from '../../../components/ProgressTaskInfoModal';
import TaskManagerProgressView from '../../task-manager/components/TaskManagerProgressView';
import '../../task-manager/TaskManagerScene.css';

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

  const projectTasks = tasks.filter(isProjectTask);

  const handleTaskRefresh = () => {
    void fetchData();
  };

  const closeEditor = () => {
    setIsTaskEditModalVisible(false);
    setEditingTask(null);
  };

  if (loading) {
    return <div className="project-companion-panel__loading">正在加载项目进度…</div>;
  }

  return (
    <section id="project-companion-panel-progress" className="project-companion-progress-panel" role="tabpanel" aria-label="进度任务">
      <div className="project-companion-panel__header">
        <div>
          <h2>进度任务</h2>
        </div>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setEditingTask(null);
            setIsTaskEditModalVisible(true);
          }}
        >
          新建项目
        </Button>
      </div>

      {projectTasks.length === 0 ? (
        <div className="project-companion-panel__empty">
          <Empty description="暂无项目型任务，可先创建一个项目" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </div>
      ) : (
        <TaskManagerProgressView
          tasks={tasks}
          progressRecords={progressRecords}
          onTaskRefresh={handleTaskRefresh}
          onView={setViewingTask}
          progressSource="manager"
        />
      )}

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
    </section>
  );
};

export default ProjectCompanionProgressPanel;
