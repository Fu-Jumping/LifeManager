import React, { useState, useEffect } from 'react';
import { Modal, List, Button, Tag, Typography, message, Empty, Popconfirm, Space } from 'antd';
import { UndoOutlined, DeleteOutlined, ClearOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { getDB, updateDB } from '../services/db';
import type { Task } from '../types';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Text } = Typography;

interface RecycleBinModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void; // Trigger refresh
}

const RecycleBinModal: React.FC<RecycleBinModalProps> = ({ visible, onCancel, onSuccess }) => {
  const [deletedTasks, setDeletedTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchDeletedTasks = async () => {
    const dbData = await getDB();
    const deleted = dbData.tasks
        .filter(t => t.deletedAt)
        .sort((a, b) => dayjs(b.deletedAt).diff(dayjs(a.deletedAt)));
    setDeletedTasks(deleted);
  };

  useEffect(() => {
    if (visible) {
      fetchDeletedTasks();
    }
  }, [visible]);

  const handleRestore = async (task: Task) => {
    try {
      setLoading(true);
      const dbData = await getDB();
      const updatedTasks = dbData.tasks.map(t => 
        t.id === task.id ? { ...t, deletedAt: undefined } : t
      );
      await updateDB('tasks', updatedTasks);
      message.success('任务已恢复');
      fetchDeletedTasks();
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
      const dbData = await getDB();
      const updatedTasks = dbData.tasks.filter(t => t.id !== taskId);
      await updateDB('tasks', updatedTasks);
      message.success('任务已彻底删除');
      fetchDeletedTasks();
      onSuccess(); // Refresh parent to ensure sync
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  const handleClearAll = async () => {
    try {
      setLoading(true);
      const dbData = await getDB();
      const updatedTasks = dbData.tasks.filter(t => !t.deletedAt);
      await updateDB('tasks', updatedTasks);
      message.success('回收站已清空');
      fetchDeletedTasks();
      onSuccess();
    } catch (error) {
      message.error('操作失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="回收站 (保留最近7天删除的任务)"
      open={visible}
      onCancel={onCancel}
      footer={[
        <Button key="close" onClick={onCancel}>关闭</Button>
      ]}
      width={700}
    >
      <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text type="secondary">共 {deletedTasks.length} 个任务</Text>
        {deletedTasks.length > 0 && (
            <Popconfirm title="确定清空回收站吗？此操作不可恢复。" onConfirm={handleClearAll}>
                <Button danger icon={<ClearOutlined />}>清空回收站</Button>
            </Popconfirm>
        )}
      </div>
      
      <List
        dataSource={deletedTasks}
        renderItem={item => (
          <List.Item
            actions={[
              <Button type="link" icon={<UndoOutlined />} onClick={() => handleRestore(item)}>恢复</Button>,
              <Popconfirm title="确定彻底删除吗？" onConfirm={() => handleDeletePermanently(item.id)}>
                <Button type="link" danger icon={<DeleteOutlined />}>彻底删除</Button>
              </Popconfirm>
            ]}
          >
            <List.Item.Meta
              title={
                  <Space>
                      <span style={{ textDecoration: 'line-through', color: '#999' }}>{item.title}</span>
                      <Tag>{dayjs(item.deletedAt).fromNow()}</Tag>
                  </Space>
              }
              description={`删除时间: ${dayjs(item.deletedAt).format('YYYY-MM-DD HH:mm:ss')}`}
            />
          </List.Item>
        )}
        locale={{ emptyText: <Empty description="回收站为空" image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
        style={{ maxHeight: '60vh', overflowY: 'auto' }}
      />
    </Modal>
  );
};

export default RecycleBinModal;
