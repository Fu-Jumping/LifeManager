import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Button, Space, Tag, Typography } from 'antd';
import { CalendarOutlined, CloseCircleOutlined, RiseOutlined, SwapRightOutlined, SyncOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import type { AppSettings, DBData } from '../types';
import { formatMonthDay } from '../utils/dateFormatting';
import type { TaskDateValue } from './TaskDateConfigModal';
const TaskDateConfigModal = lazy(() => import('./TaskDateConfigModal'));

export type { TaskDateValue } from './TaskDateConfigModal';

const { Text } = Typography;
const dialogFallback = null;

interface TaskDatePickerProps {
  value?: TaskDateValue;
  onChange?: (value: TaskDateValue) => void;
}

const TaskDatePicker: React.FC<TaskDatePickerProps> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const db = await getDB();
        if (db.settings) setSettings(db.settings);
      } catch (error) {
        console.error('Failed to load settings db', error);
      }
    })();

    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (detail?.key === 'settings' && detail.value) {
        setSettings(detail.value as AppSettings);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  const handleQuickSelect = (type: 'today' | 'tomorrow' | 'none') => {
    const today = dayjs();
    const nextDate =
      type === 'today'
        ? today.format('YYYY-MM-DD')
        : type === 'tomorrow'
          ? today.add(1, 'day').format('YYYY-MM-DD')
          : undefined;

    onChange?.({
      dateMode: 'single',
      startDate: nextDate,
    });
    setOpen(false);
  };

  const renderSummary = () => {
    if (!value || !value.startDate) {
      return <Text type="secondary">无日期</Text>;
    }

    if (value.dateMode === 'single') {
      const date = dayjs(value.startDate);
      if (date.isSame(dayjs(), 'day')) {
        return <Tag color="green">今天</Tag>;
      }
      if (date.isSame(dayjs().add(1, 'day'), 'day')) {
        return <Tag color="blue">明天</Tag>;
      }
      return <Tag color="default">{formatMonthDay(date, settings || undefined)}</Tag>;
    }

    if (value.dateMode === 'range') {
      return (
        <Tag color="cyan">
          {formatMonthDay(dayjs(value.startDate), settings || undefined)} <SwapRightOutlined /> {value.endDate ? formatMonthDay(dayjs(value.endDate), settings || undefined) : '?'}
        </Tag>
      );
    }

    if (value.dateMode === 'recurring') {
      return (
        <Tag color="purple">
          <SyncOutlined /> 循环
        </Tag>
      );
    }

    if (value.dateMode === 'progress') {
      const projectLabel = value.projectMeta?.kind === 'continuous' ? '持续项目' : '项目';
      return (
        <Tag color="orange">
          <RiseOutlined /> {projectLabel}
        </Tag>
      );
    }

    return <Text type="secondary">无日期</Text>;
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Space.Compact>
        <Button onClick={() => handleQuickSelect('today')}>今天</Button>
        <Button onClick={() => handleQuickSelect('tomorrow')}>明天</Button>
        <Button onClick={() => handleQuickSelect('none')} icon={<CloseCircleOutlined />} />
      </Space.Compact>

      <Button icon={<CalendarOutlined />} onClick={() => setOpen(true)}>
        {renderSummary()}
      </Button>

      {open ? (
        <Suspense fallback={dialogFallback}>
          <TaskDateConfigModal
            open={open}
            value={value}
            onCancel={() => setOpen(false)}
            onChange={(nextValue) => {
              onChange?.(nextValue);
              setOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default TaskDatePicker;
