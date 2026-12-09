import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Typography } from 'antd';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import type { AppSettings, DBData } from '../types';
import { formatMonthDay } from '../utils/dateFormatting';
import type { TaskDateValue } from './TaskDateConfigModal';
import { DSButton, DSGhostButton, DSTag, FigmaIcon } from './design-system';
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
        return <DSTag color="green" size="sm">今天</DSTag>;
      }
      if (date.isSame(dayjs().add(1, 'day'), 'day')) {
        return <DSTag color="blue" size="sm">明天</DSTag>;
      }
      return <DSTag color="grey" size="sm">{formatMonthDay(date, settings || undefined)}</DSTag>;
    }

    if (value.dateMode === 'range') {
      return (
        <DSTag color="blue" size="sm">
          {formatMonthDay(dayjs(value.startDate), settings || undefined)}
          <FigmaIcon name="swap-right" size={11} />
          {value.endDate ? formatMonthDay(dayjs(value.endDate), settings || undefined) : '?'}
        </DSTag>
      );
    }

    if (value.dateMode === 'recurring') {
      return (
        <DSTag color="purple" size="sm" icon="sync">
          循环
        </DSTag>
      );
    }

    if (value.dateMode === 'progress') {
      const projectLabel = value.projectMeta?.kind === 'continuous' ? '持续项目' : '项目';
      return (
        <DSTag color="yellow" size="sm" icon="rise">
          {projectLabel}
        </DSTag>
      );
    }

    return <Text type="secondary">无日期</Text>;
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <DSButton intent="solid" mode="outlined" size="sm" onClick={() => handleQuickSelect('today')}>今天</DSButton>
        <DSButton intent="solid" mode="outlined" size="sm" onClick={() => handleQuickSelect('tomorrow')}>明天</DSButton>
        <DSGhostButton
          iconOnly
          size="sm"
          icon="close-circle"
          aria-label="清除日期"
          onClick={() => handleQuickSelect('none')}
        />
      </div>

      <DSButton
        intent="solid"
        mode="outlined"
        size="sm"
        icon="calendar"
        aria-label="打开日期配置"
        onClick={() => setOpen(true)}
      >
        {renderSummary()}
      </DSButton>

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
