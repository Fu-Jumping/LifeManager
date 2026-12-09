import React, { useEffect, useMemo, useState } from 'react';
import { Empty, Popconfirm, Tooltip, Typography, message } from 'antd';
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
import { PaperModal } from './paper/Paper';
import { DSButton, DSGhostButton, DSTag } from './design-system';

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
      <PaperModal
        open={visible}
        title="回收站"
        subtitle="保留最近 7 天删除的任务"
        onClose={handleClose}
        kind="recycle"
        size="standard"
        width={760}
        fixedFooter
        closeLabel="关闭回收站"
        dataTestId="recycle-bin-paper-modal"
        footer={(
          <div className="recycle-bin-paper__footer">
            {deletedTasks.length > 0 ? (
              <Popconfirm
                title="确定清空回收站吗？此操作不可恢复。"
                onConfirm={handleClearAll}
                okText="确认清空"
                cancelText="取消"
                okButtonProps={{ danger: true, loading }}
                open={openConfirmKey === 'clear-all'}
                onOpenChange={(nextOpen) => setOpenConfirmKey(nextOpen ? 'clear-all' : null)}
                destroyOnHidden
              >
                <DSButton
                  intent="danger"
                  mode="secondary"
                  icon="clear"
                  data-testid="recycle-bin-clear-all"
                  loading={loading}
                  className="recycle-bin-paper__clear"
                >
                  清空回收站
                </DSButton>
              </Popconfirm>
            ) : null}
            <DSButton intent="solid" mode="secondary" data-testid="recycle-bin-close" onClick={handleClose}>关闭</DSButton>
          </div>
        )}
      >
        <div className="recycle-bin-paper">
          <div className="recycle-bin-paper__summary">
            <Text type="secondary">{taskCountText}</Text>
          </div>

          {deletedTasks.length === 0 ? (
            <div className="recycle-bin-paper__empty">
              <Empty
                description="回收站为空"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            </div>
          ) : (
            <div className="recycle-bin-paper__cards">
              {deletedTasks.map((item) => (
                <article key={item.id} className="recycle-bin-paper__card">
                  <div className="recycle-bin-paper__card-main">
                    <div className="recycle-bin-paper__card-title" title={item.title}>
                      {item.title}
                    </div>
                    <div className="recycle-bin-paper__deleted-time">
                      删除时间：{dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}
                    </div>
                    <DSTag size="sm" color="grey" className="recycle-bin-paper__relative-time">
                      {dayjs(item.deletedAt).fromNow()}
                    </DSTag>
                  </div>

                  <div className="recycle-bin-paper__card-actions">
                    <Tooltip title="查看任务详情">
                      <DSGhostButton
                        size="sm"
                        shape="rounded"
                        iconOnly
                        icon="eye"
                        aria-label="查看任务详情"
                        data-testid={`recycle-bin-preview-${item.id}`}
                        onClick={() => handlePreview(item)}
                      />
                    </Tooltip>
                    <Tooltip title="恢复任务">
                      <DSGhostButton
                        size="sm"
                        shape="rounded"
                        iconOnly
                        icon="undo"
                        aria-label="恢复任务"
                        data-testid={`recycle-bin-restore-${item.id}`}
                        disabled={loading}
                        onClick={() => void handleRestore(item)}
                      />
                    </Tooltip>
                    {previewTask ? (
                      <Tooltip title="彻底删除任务">
                        <DSGhostButton
                          size="sm"
                          shape="rounded"
                          iconOnly
                          intent="danger"
                          icon="trash"
                          aria-label="彻底删除任务"
                          data-testid={`recycle-bin-delete-${item.id}`}
                          disabled={loading}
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
                        destroyOnHidden
                      >
                        <Tooltip title="彻底删除任务">
                          <DSGhostButton
                            size="sm"
                            shape="rounded"
                            iconOnly
                            intent="danger"
                            icon="trash"
                            aria-label="彻底删除任务"
                            data-testid={`recycle-bin-delete-${item.id}`}
                            disabled={loading}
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
      </PaperModal>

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
