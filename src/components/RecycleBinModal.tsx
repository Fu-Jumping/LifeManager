import React, { useEffect, useState } from 'react';
import { Modal, Button, Tag, Typography, message, Empty, Popconfirm, Space } from 'antd';
import { UndoOutlined, DeleteOutlined, ClearOutlined } from '@ant-design/icons';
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

  const fetchDeletedTasks = async () => {
    const dbData = await getDB();
    setDeletedTasks(sortDeletedTasks(dbData.tasks));
  };

  useEffect(() => {
    if (visible) {
      void fetchDeletedTasks();
    }
  }, [visible]);

  const handleRestore = async (task: Task) => {
    try {
      setLoading(true);
      const commandResult = await restoreDeletedTask(task.id);
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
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
      const commandResult = await permanentlyDeleteTask(taskId);
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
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
      const commandResult = await clearDeletedTasks();
      setDeletedTasks(sortDeletedTasks(commandResult.tasks ?? []));
      message.success('回收站已清空');
      onSuccess();
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="回收站（保留最近 7 天删除的任务）"
      open={visible}
      onCancel={onCancel}
      footer={[<Button key="close" onClick={onCancel}>关闭</Button>]}
      width={700}
    >
      <div
        style={{
          marginBottom: 16,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Text type="secondary">共 {deletedTasks.length} 个任务</Text>
        {deletedTasks.length > 0 && (
          <Popconfirm
            title="确定清空回收站吗？此操作不可恢复。"
            onConfirm={handleClearAll}
          >
            <Button
              danger
              icon={<ClearOutlined />}
              data-testid="recycle-bin-clear-all"
              loading={loading}
            >
              清空回收站
            </Button>
          </Popconfirm>
        )}
      </div>

      {deletedTasks.length === 0 ? (
        <Empty
          description="回收站为空"
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      ) : (
        <div style={{ maxHeight: '60vh', overflowY: 'auto' }}>
          {deletedTasks.map((item, index) => (
            <div
              key={item.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 16,
                padding: '12px 0',
                borderBottom:
                  index === deletedTasks.length - 1
                    ? 'none'
                    : '1px solid var(--color-border-light)',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <Space>
                  <span style={{ textDecoration: 'line-through', color: '#999' }}>
                    {item.title}
                  </span>
                  <Tag>{dayjs(item.deletedAt).fromNow()}</Tag>
                </Space>
                <div style={{ marginTop: 4, color: 'var(--color-text-secondary)' }}>
                  删除时间: {dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}
                </div>
              </div>

              <Space>
                <Button
                  type="link"
                  icon={<UndoOutlined />}
                  data-testid={`recycle-bin-restore-${item.id}`}
                  loading={loading}
                  onClick={() => handleRestore(item)}
                >
                  恢复
                </Button>
                <Popconfirm
                  title="确定彻底删除吗？"
                  onConfirm={() => handleDeletePermanently(item.id)}
                >
                  <Button
                    type="link"
                    danger
                    icon={<DeleteOutlined />}
                    data-testid={`recycle-bin-delete-${item.id}`}
                    loading={loading}
                  >
                    彻底删除
                  </Button>
                </Popconfirm>
              </Space>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
};

export default RecycleBinModal;
