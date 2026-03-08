import React, { useState, useEffect } from 'react';
import { Button, Tag, Typography, Space } from 'antd';
import { CalendarOutlined, SwapRightOutlined, SyncOutlined, CloseCircleOutlined, RiseOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import type { AppSettings, DBData } from '../types';
import { formatMonthDay } from '../utils/timeUtils';
import TaskDateConfigModal from './TaskDateConfigModal';
import type { TaskDateValue } from './TaskDateConfigModal';
export type { TaskDateValue } from './TaskDateConfigModal';

const { Text } = Typography;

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
            } catch (e) {
                console.error('Failed to load settings db', e);
            }
        })();
        const handler = (event: Event) => {
            const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
            if (detail?.key === 'settings' && detail.value) setSettings(detail.value as AppSettings);
        };
        window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
        return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
    }, []);

    const handleQuickSelect = (type: 'today' | 'tomorrow' | 'none') => {
        const today = dayjs();
        let newDate: string | undefined = undefined;
        
        if (type === 'today') newDate = today.format('YYYY-MM-DD');
        else if (type === 'tomorrow') newDate = today.add(1, 'day').format('YYYY-MM-DD');
        
        onChange?.({ 
            dateMode: 'single', 
            startDate: newDate 
        });
        setOpen(false);
    };

    const renderSummary = () => {
        if (!value || !value.startDate) return <Text type="secondary">无日期</Text>;
        
        if (value.dateMode === 'single') {
            const date = dayjs(value.startDate);
            const isToday = date.isSame(dayjs(), 'day');
            const isTomorrow = date.isSame(dayjs().add(1, 'day'), 'day');
            
            let text = formatMonthDay(date, settings || undefined);
            let color = 'default';
            
            if (isToday) { text = '今天'; color = 'green'; }
            else if (isTomorrow) { text = '明天'; color = 'blue'; }
            
            return <Tag color={color}>{text}</Tag>;
        }
        
        if (value.dateMode === 'range') {
            return (
                <Tag color="cyan">
                    {formatMonthDay(dayjs(value.startDate), settings || undefined)} <SwapRightOutlined /> {value.endDate ? formatMonthDay(dayjs(value.endDate), settings || undefined) : '?'}
                </Tag>
            );
        }
        
        if (value.dateMode === 'recurring') {
            return <Tag color="purple"><SyncOutlined /> 循环</Tag>;
        }

        if (value.dateMode === 'progress') {
            return <Tag color="orange"><RiseOutlined /> 进度</Tag>;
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

            <TaskDateConfigModal
                open={open}
                value={value}
                onCancel={() => setOpen(false)}
                onChange={(next) => {
                    onChange?.(next);
                    setOpen(false);
                }}
            />
        </div>
    );
};

export default TaskDatePicker;
