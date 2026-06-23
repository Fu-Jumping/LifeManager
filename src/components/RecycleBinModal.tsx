import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Popconfirm, Tag, Tooltip, Typography, message } from 'antd';
import { ClearOutlined, DeleteOutlined, EyeOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { getDB } from '../services/db';
import {
  clearDeletedTasks,
  permanentlyDeleteTask,
  restoreDeletedTask,
} from '../commands/tasks';
import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';
import TaskInfoModal from './TaskInfoModal';
import ProgressTaskInfoModal from './ProgressTaskInfoModal';
import {
  GreenhouseModal,
  greenhouseModalFloatingPanelClassNames,
} from './greenhouse-modal';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Text } = Typography;

interface RecycleBinModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}

const sortDeletedTasks = (tasks: Task[]) =>
  tasks
    .filter((task) => task.deletedAt)
    .sort((a, b) => dayjs(b.deletedAt).diff(dayjs(a.deletedAt)));

const RecycleBinModal: React.FC<RecycleBinModalProps> = ({
  visible,
  onCancel,
  onSuccess,
}) => {
  const [deletedTasks, setDeletedTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [previewTask, setPreviewTask] = useState<Task | null>(null);
  const [openConfirmKey, setOpenConfirmKey] = useState<string | null>(null);
  const [confirmResetKey, setConfirmResetKey] = useState(0);

  const taskCountText = useMemo(() => `共 ${deletedTasks.length} 个任务`, [deletedTasks.length]);

  const fetchDeletedTasks = async () => {
    const dbData = await getDB();
    setDeletedTasks(sortDeletedTasks(dbData.tasks));
  };

  useEffect(() => {
    if (visible) {
      void fetchDeletedTasks();
    } else {
      setPreviewTask(null);
      setOpenConfirmKey(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!previewTask) return;
    const latestPreviewTask = deletedTasks.find((task) => task.id === previewTask.id);
    if (!latestPreviewTask) {
      setPreviewTask(null);
      return;
    }
    if (latestPreviewTask !== previewTask) {
      setPreviewTask(latestPreviewTask);
    }
  }, [deletedTasks, previewTask]);

  const handleClose = () => {
    setPreviewTask(null);
    setOpenConfirmKey(null);
    onCancel();
  };

  const handlePreview = (task: Task) => {
    setOpenConfirmKey(null);
    setConfirmResetKey((key) => key + 1);
    setPreviewTask(task);
  };

  const handleRestore = async (task: Task) => {
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await restoreDeletedTask(task.id);
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
      setPreviewTask(null);
      message.success('任务已恢复');
      onSuccess();
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  const handleDeletePermanently = async (taskId: string) => {
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await permanentlyDeleteTask(taskId);
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
      setPreviewTask(null);
      message.success('任务已彻底删除');
      onSuccess();
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  const handleClearAll = async () => {
    try {
      setLoading(true);
      setOpenConfirmKey(null);
      const commandResult = await clearDeletedTasks();
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
      setPreviewTask(null);
      message.success('回收站已清空');
      onSuccess();
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <GreenhouseModal
        open={visible}
        title="回收站"
        subtitle="保留最近 7 天删除的任务"
        onClose={handleClose}
        kind="recycle"
        size="standard"
        width={760}
        fixedFooter
        closeLabel="关闭回收站"
        dataTestId="recycle-bin-greenhouse-modal"
        footer={(
          <div className="recycle-bin-greenhouse__footer">
            {deletedTasks.length > 0 ? (
              <Popconfirm
                title="确定清空回收站吗？此操作不可恢复。"
                onConfirm={handleClearAll}
                okText="确认清空"
                cancelText="取消"
                okButtonProps={{ danger: true, loading }}
                open={openConfirmKey === 'clear-all'}
                onOpenChange={(nextOpen) => setOpenConfirmKey(nextOpen ? 'clear-all' : null)}
                classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
                destroyOnHidden
              >
                <Button
                  danger
                  icon={<ClearOutlined />}
                  data-testid="recycle-bin-clear-all"
                  loading={loading}
                  className="recycle-bin-greenhouse__clear"
                >
                  清空回收站
                </Button>
              </Popconfirm>
            ) : null}
            <Button data-testid="recycle-bin-close" onClick={handleClose}>关闭</Button>
          </div>
        )}
      >
        <div className="recycle-bin-greenhouse">
          <div className="recycle-bin-greenhouse__summary">
            <Text type="secondary">{taskCountText}</Text>
          </div>

          {deletedTasks.length === 0 ? (
            <div className="recycle-bin-greenhouse__empty">
              <Empty
                description="回收站为空"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            </div>
          ) : (
            <div className="recycle-bin-greenhouse__cards">
              {deletedTasks.map((item) => (
                <article key={item.id} className="recycle-bin-greenhouse__card">
                  <div className="recycle-bin-greenhouse__card-main">
                    <div className="recycle-bin-greenhouse__card-title" title={item.title}>
                      {item.title}
                    </div>
                    <div className="recycle-bin-greenhouse__deleted-time">
                      删除时间：{dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}
                    </div>
                    <Tag className="recycle-bin-greenhouse__relative-time">
                      {dayjs(item.deletedAt).fromNow()}
                    </Tag>
                  </div>

                  <div className="recycle-bin-greenhouse__card-actions">
                    <Tooltip
                      title="查看任务详情"
                      classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
                    >
                      <Button
                        type="text"
                        shape="circle"
                        icon={<EyeOutlined />}
                        aria-label="查看任务详情"
                        data-testid={`recycle-bin-preview-${item.id}`}
                        onClick={() => handlePreview(item)}
                      />
                    </Tooltip>
                    <Tooltip
                      title="恢复任务"
                      classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
                    >
                      <Button
                        type="text"
                        shape="circle"
                        icon={<UndoOutlined />}
                        aria-label="恢复任务"
                        data-testid={`recycle-bin-restore-${item.id}`}
                        loading={loading}
                        onClick={() => void handleRestore(item)}
                      />
                    </Tooltip>
                    {previewTask ? (
                      <Tooltip
                        title="彻底删除任务"
                        classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
                      >
                        <Button
                          type="text"
                          danger
                          shape="circle"
                          icon={<DeleteOutlined />}
                          aria-label="彻底删除任务"
                          data-testid={`recycle-bin-delete-${item.id}`}
                          loading={loading}
                        />
                      </Tooltip>
                    ) : (
                      <Popconfirm
                        key={`${item.id}-${confirmResetKey}`}
                        title="确定彻底删除吗？"
                        onConfirm={() => handleDeletePermanently(item.id)}
                        okText="确认彻底删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true, loading }}
                        open={openConfirmKey === `delete-${item.id}`}
                        onOpenChange={(nextOpen) => setOpenConfirmKey(nextOpen ? `delete-${item.id}` : null)}
                        classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
                        destroyOnHidden
                      >
                        <Tooltip
                          title="彻底删除任务"
                          classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
                        >
                          <Button
                            type="text"
                            danger
                            shape="circle"
                            icon={<DeleteOutlined />}
                            aria-label="彻底删除任务"
                            data-testid={`recycle-bin-delete-${item.id}`}
                            loading={loading}
                          />
                        </Tooltip>
                      </Popconfirm>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </GreenhouseModal>

      {previewTask ? (
        isProjectTask(previewTask) ? (
          <ProgressTaskInfoModal
            open
            readonly
            stackLevel={2}
            task={previewTask}
            onClose={() => setPreviewTask(null)}
            onEdit={() => undefined}
            onChanged={() => {
              void fetchDeletedTasks();
              onSuccess();
            }}
          />
        ) : (
          <TaskInfoModal
            open
            readonly
            stackLevel={2}
            task={previewTask}
            onClose={() => setPreviewTask(null)}
            onEdit={() => undefined}
            onChanged={() => {
              void fetchDeletedTasks();
              onSuccess();
            }}
          />
        )
      ) : null}
    </>
  );
};

export default RecycleBinModal;
