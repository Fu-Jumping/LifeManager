import React, { useEffect, useMemo, useState } from 'react';
import {
  Typography,
  Card,
  Button,
  Tag,
  Row,
  Col,
  Progress,
  Space,
  Empty,
  Popconfirm,
  App,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { AppSettings, Countdown, DBData } from '../types';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { countdownRepository } from '../repositories/countdownRepository';
import { deleteCountdown, saveCountdown, type CountdownSaveInput } from '../commands/countdowns';
import {
  getCountdownMetrics,
  getCountdownProgress,
} from '../services/countdownMetrics';
import { formatDate, formatTime } from '../utils/dateFormatting';
import CountdownFormModal, { COUNTDOWN_CATEGORIES } from '../components/countdown/CountdownFormModal';
import { greenhouseModalFloatingPanelClassNames } from '../components/greenhouse-modal';

const { Title, Text } = Typography;

interface CountdownTimerProps {
  embedded?: boolean;
}

const sortCountdowns = (items: Countdown[]) => (
  [...items].sort((left, right) => dayjs(left.targetDate).diff(dayjs(right.targetDate)))
);

const CountdownTimer: React.FC<CountdownTimerProps> = ({ embedded = false }) => {
  const { message } = App.useApp();
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingCountdown, setEditingCountdown] = useState<Countdown | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [, setTick] = useState(0);

  const fetchCountdowns = async () => {
    const [items, db] = await Promise.all([
      countdownRepository.readAll(),
      getDB(),
    ]);
    setCountdowns(sortCountdowns(items));
    if (db.settings) setSettings(db.settings);
  };

  useEffect(() => {
    void fetchCountdowns();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;

      if (detail.key === 'settings' && detail.value) {
        setSettings(detail.value as AppSettings);
      }
      if (detail.key === 'countdowns' && Array.isArray(detail.value)) {
        setCountdowns(sortCountdowns(detail.value as Countdown[]));
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleAdd = () => {
    setEditingCountdown(null);
    setIsModalVisible(true);
  };

  const handleEdit = (item: Countdown) => {
    setEditingCountdown(item);
    setIsModalVisible(true);
  };

  const handleDelete = async (id: string) => {
    try {
      const result = await deleteCountdown(id);
      if (!result.changed) return;
      setCountdowns(sortCountdowns(result.countdowns));
      message.success('已删除');
    } catch (error) {
      console.error('Delete countdown failed:', error);
      message.error('删除失败');
    }
  };

  const handleSave = async (input: CountdownSaveInput) => {
    try {
      const result = await saveCountdown(input);
      setCountdowns(sortCountdowns(result.countdowns));
      setIsModalVisible(false);
      setEditingCountdown(null);
      message.success(result.created ? '已添加' : '已更新');
    } catch (error) {
      console.error('Save countdown failed:', error);
      message.error('保存失败');
    }
  };

  const filteredCountdowns = useMemo(() => countdowns.filter((item) => {
    if (selectedCategory === 'All') return true;
    if (selectedCategory === 'Other') {
      return !COUNTDOWN_CATEGORIES.some((category) => category.value === item.category);
    }
    return item.category === selectedCategory;
  }), [countdowns, selectedCategory]);

  return (
    <div
      className={`countdown-timer-page${embedded ? ' countdown-timer-page--embedded' : ''}`}
      style={{
        padding: embedded ? 0 : 24,
        maxWidth: embedded ? 'none' : 1200,
        margin: embedded ? 0 : '0 auto',
      }}
      data-testid="countdown-timer-page"
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, gap: 16 }}>
        <Space wrap>
          <Button
            type={selectedCategory === 'All' ? 'primary' : 'default'}
            onClick={() => setSelectedCategory('All')}
            shape="round"
          >
            全部
          </Button>
          {COUNTDOWN_CATEGORIES.map((category) => (
            <Button
              key={category.value}
              type={selectedCategory === category.value ? 'primary' : 'default'}
              onClick={() => setSelectedCategory(category.value)}
              shape="round"
              style={selectedCategory === category.value
                ? { background: category.color, borderColor: category.color }
                : {}}
            >
              {category.label}
            </Button>
          ))}
        </Space>
        <Button type="primary" icon={<PlusOutlined />} onClick={handleAdd} size="large" shape="round">
          新建倒计时
        </Button>
      </div>

      {filteredCountdowns.length === 0 ? (
        <Empty description="还没有倒计时，创建一个吧！" style={{ marginTop: 100 }} />
      ) : (
        <Row gutter={[24, 24]}>
          {filteredCountdowns.map((item) => {
            const metrics = getCountdownMetrics(item.targetDate);
            const categoryConfig = COUNTDOWN_CATEGORIES.find((category) => category.value === item.category)
              || { label: item.category, value: 'Other', color: '#bfbfbf' };
            const percent = getCountdownProgress(item.createdAt, item.targetDate);

            return (
              <Col xs={24} sm={12} md={8} lg={6} key={item.id}>
                <Card
                  hoverable
                  actions={[
                    <EditOutlined key="edit" onClick={() => handleEdit(item)} />,
                    <Popconfirm
                      key="delete"
                      title="确定删除吗?"
                      onConfirm={() => void handleDelete(item.id)}
                      classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
                    >
                      <DeleteOutlined style={{ color: '#ff4d4f' }} />
                    </Popconfirm>,
                  ]}
                  style={{
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    borderRadius: 16,
                    overflow: 'hidden',
                    borderTop: `6px solid ${item.color || categoryConfig.color}`,
                    opacity: metrics.isPast ? 0.8 : 1,
                    background: 'var(--color-bg-container)',
                  }}
                  bodyStyle={{ flex: 1, padding: '20px 24px' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12, gap: 8 }}>
                    <Tag color={item.color || categoryConfig.color} style={{ marginRight: 0 }}>
                      {categoryConfig.label}
                    </Tag>
                    <Text type="secondary" style={{ fontSize: 12, color: 'var(--color-text-secondary)', textAlign: 'right' }}>
                      {(() => {
                        const target = dayjs(item.targetDate);
                        const date = formatDate(target, settings || undefined);
                        if (metrics.isAllDay) return date;
                        return `${date} ${formatTime(target.format('HH:mm'), settings || undefined)}`;
                      })()}
                    </Text>
                  </div>

                  <Title level={4} style={{ marginBottom: 24, marginTop: 0, color: 'var(--color-text-main)' }} ellipsis={{ tooltip: item.title }}>
                    {item.title}
                  </Title>

                  <div style={{ textAlign: 'center', marginBottom: 20 }}>
                    {metrics.isPast ? (
                      <div>
                        <div style={{ color: 'var(--color-text-tertiary)', fontSize: 14, marginBottom: 4 }}>已过去</div>
                        <div style={{ color: '#ff4d4f', fontSize: 24, fontWeight: 'bold' }}>
                          {metrics.days > 0 && `${metrics.days}天 `}
                          {metrics.hours.toString().padStart(2, '0')}:
                          {metrics.minutes.toString().padStart(2, '0')}:
                          {metrics.seconds.toString().padStart(2, '0')}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div style={{ color: 'var(--color-text-tertiary)', fontSize: 14, marginBottom: 4 }}>还有</div>
                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: 4 }}>
                          {metrics.days > 0 && (
                            <>
                              <span style={{ fontSize: 32, fontWeight: 'bold', color: 'var(--color-primary)' }}>{metrics.days}</span>
                              <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)', marginRight: 8 }}>天</span>
                            </>
                          )}
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{metrics.hours.toString().padStart(2, '0')}</span>
                          <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)' }}>:</span>
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{metrics.minutes.toString().padStart(2, '0')}</span>
                          <span style={{ fontSize: 14, color: 'var(--color-text-tertiary)' }}>:</span>
                          <span style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{metrics.seconds.toString().padStart(2, '0')}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div style={{ marginTop: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 4 }}>
                      <span>进度</span>
                      <span>{metrics.isPast ? '100%' : `${percent}%`}</span>
                    </div>
                    <Progress percent={metrics.isPast ? 100 : percent} showInfo={false} status={metrics.isPast ? 'exception' : 'active'} strokeColor={item.color || categoryConfig.color} size="small" />
                  </div>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      <CountdownFormModal
        open={isModalVisible}
        countdown={editingCountdown}
        onClose={() => {
          setIsModalVisible(false);
          setEditingCountdown(null);
        }}
        onSave={handleSave}
      />
    </div>
  );
};

export default CountdownTimer;
