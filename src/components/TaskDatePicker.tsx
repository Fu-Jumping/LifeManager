import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { DatePicker, Popconfirm, Typography } from 'antd';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { paperFloatingPanelClassNames } from './paper/paperFloatingPanel';
import type { AppSettings, DBData } from '../types';
import { formatMonthDay } from '../utils/dateFormatting';
import { normalizeDayStartHour } from '../utils/logicalDate';
import { useLogicalToday } from '../hooks/useLogicalToday';
import type { TaskDateValue } from './TaskDateConfigModal';
import { DSButton, DSGhostButton, DSTag, FigmaIcon } from './design-system';
const TaskDateConfigModal = lazy(() => import('./TaskDateConfigModal'));

export type { TaskDateValue } from './TaskDateConfigModal';

const { Text } = Typography;
const dialogFallback = null;

interface TaskDatePickerProps {
  value?: TaskDateValue;
  onChange?: (value: TaskDateValue) => void;
  singleDateOnly?: boolean;
  dayStartHour?: number;
  taskTimeSpent?: number;
}

const TaskDatePicker: React.FC<TaskDatePickerProps> = ({
  value,
  onChange,
  singleDateOnly = false,
  dayStartHour,
  taskTimeSpent,
}) => {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const resolvedDayStartHour =
    dayStartHour !== undefined
      ? normalizeDayStartHour(dayStartHour)
      : normalizeDayStartHour(settings?.schedule?.dayStartHour);
  const logicalTodayStr = useLogicalToday(resolvedDayStartHour);
  const logicalToday = useMemo(() => dayjs(logicalTodayStr).startOf('day'), [logicalTodayStr]);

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
    const nextDate =
      type === 'today'
        ? logicalToday.format('YYYY-MM-DD')
        : type === 'tomorrow'
          ? logicalToday.add(1, 'day').format('YYYY-MM-DD')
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
      if (date.isSame(logicalToday, 'day')) {
        return <DSTag color="green" size="sm">今天</DSTag>;
      }
      if (date.isSame(logicalToday.add(1, 'day'), 'day')) {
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
          重复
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

  const isRecurringValue = value?.dateMode === 'recurring';

  const renderQuickAction = (
    type: 'today' | 'tomorrow' | 'none',
    node: React.ReactElement,
  ) => {
    if (!isRecurringValue) {
      return node;
    }
    return (
      <Popconfirm
        title="改为单日任务？"
        description="将取消重复规则，保存后历史打卡记录会被清除。"
        okText="仍要更改"
        cancelText="保留重复"
        okButtonProps={{ danger: true }}
        onConfirm={() => handleQuickSelect(type)}
        classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
      >
        {node}
      </Popconfirm>
    );
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {renderQuickAction(
          'today',
          <DSButton
            intent="solid"
            mode="outlined"
            size="sm"
            onClick={isRecurringValue ? undefined : () => handleQuickSelect('today')}
          >
            今天
          </DSButton>,
        )}
        {renderQuickAction(
          'tomorrow',
          <DSButton
            intent="solid"
            mode="outlined"
            size="sm"
            onClick={isRecurringValue ? undefined : () => handleQuickSelect('tomorrow')}
          >
            明天
          </DSButton>,
        )}
        {!singleDateOnly ? renderQuickAction(
          'none',
          <DSGhostButton
            iconOnly
            size="sm"
            icon="close-circle"
            aria-label="清除日期"
            title="清除日期"
            disabled={!value?.startDate}
            onClick={isRecurringValue ? undefined : () => handleQuickSelect('none')}
          />,
        ) : null}
      </div>

      {singleDateOnly ? (
        <DatePicker
          size="small"
          allowClear={false}
          aria-label="改期至单日"
          value={value?.startDate ? dayjs(value.startDate) : null}
          onChange={(nextDate) => {
            if (!nextDate) return;
            onChange?.({
              dateMode: 'single',
              startDate: nextDate.format('YYYY-MM-DD'),
            });
          }}
        />
      ) : (
        <DSButton
          intent="solid"
          mode="outlined"
          size="sm"
          icon="calendar"
          aria-label="打开日期配置"
          title="打开日期与项目配置"
          onClick={() => setOpen(true)}
        >
          {renderSummary()}
        </DSButton>
      )}

      {!singleDateOnly && open ? (
        <Suspense fallback={dialogFallback}>
          <TaskDateConfigModal
            open={open}
            value={value}
            taskTimeSpent={taskTimeSpent}
            dayStartHour={resolvedDayStartHour}
            logicalToday={logicalTodayStr}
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
