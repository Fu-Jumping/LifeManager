import React, { useState, useEffect, useMemo } from 'react';
import { DatePicker, Radio, Tabs, Space, Select, InputNumber, Button, Popover, Tag, Typography } from 'antd';
import { CalendarOutlined, SwapRightOutlined, SyncOutlined, MoreOutlined, CloseCircleOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import type { AppSettings, DBData, Task, DateMode } from '../types';
import { formatMonthDay } from '../utils/timeUtils';

const { RangePicker } = DatePicker;
const { Option } = Select;
const { Text } = Typography;

export interface TaskDateValue {
    dateMode: DateMode;
    startDate?: string;
    endDate?: string;
    recurringRule?: Task['recurringRule'];
}

interface TaskDatePickerProps {
    value?: TaskDateValue;
    onChange?: (value: TaskDateValue) => void;
}

const TaskDatePicker: React.FC<TaskDatePickerProps> = ({ value, onChange }) => {
    const [open, setOpen] = useState(false);
    const [settings, setSettings] = useState<AppSettings | null>(null);
    
    const [internalMode, setInternalMode] = useState<DateMode>('single');
    const [singleDate, setSingleDate] = useState<Dayjs | null>(null);
    const [rangeDates, setRangeDates] = useState<[Dayjs | null, Dayjs | null]>([null, null]);
    
    // Recurring state
    const [freq, setFreq] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
    const [interval, setInterval] = useState(1);

    useEffect(() => {
        if (value) {
            setInternalMode(value.dateMode || 'single');
            if (value.startDate) {
                setSingleDate(dayjs(value.startDate));
                if (value.endDate) {
                    setRangeDates([dayjs(value.startDate), dayjs(value.endDate)]);
                } else {
                    setRangeDates([dayjs(value.startDate), null]);
                }
            } else {
                setSingleDate(null);
                setRangeDates([null, null]);
            }
            
            if (value.recurringRule) {
                setFreq(value.recurringRule.frequency);
                setInterval(value.recurringRule.interval);
            }
        }
    }, [value]);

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

    const triggerChange = (updates: Partial<TaskDateValue>) => {
        const newValue = { 
            dateMode: internalMode, 
            startDate: singleDate?.format('YYYY-MM-DD'),
            endDate: undefined,
            recurringRule: undefined,
            ...updates 
        };
        
        // Clean up based on mode
        if (newValue.dateMode === 'single') {
            newValue.endDate = undefined;
            newValue.recurringRule = undefined;
        } else if (newValue.dateMode === 'range') {
            newValue.recurringRule = undefined;
        } else if (newValue.dateMode === 'recurring') {
            // For recurring, startDate is the start of the rule
            newValue.endDate = undefined; 
        }

        onChange?.(newValue as TaskDateValue);
    };

    const handleQuickSelect = (type: 'today' | 'tomorrow' | 'none') => {
        const today = dayjs();
        let newDate: Dayjs | null = null;
        
        if (type === 'today') newDate = today;
        else if (type === 'tomorrow') newDate = today.add(1, 'day');
        
        setInternalMode('single');
        setSingleDate(newDate);
        
        triggerChange({ 
            dateMode: 'single', 
            startDate: newDate?.format('YYYY-MM-DD') 
        });
        setOpen(false);
    };

    const handleModeChange = (mode: DateMode) => {
        setInternalMode(mode);
        // Don't trigger change immediately, wait for user input
    };

    const handleSingleDateChange = (date: Dayjs | null) => {
        setSingleDate(date);
        triggerChange({ 
            dateMode: 'single', 
            startDate: date?.format('YYYY-MM-DD') 
        });
    };

    const handleStartDateChange = (date: Dayjs | null) => {
        const newRange: [Dayjs | null, Dayjs | null] = [date, rangeDates[1]];
        setRangeDates(newRange);
        
        // Ensure end date is after start date if both exist
        if (date && rangeDates[1] && date.isAfter(rangeDates[1])) {
             // Reset end date if invalid
             newRange[1] = null;
             setRangeDates([date, null]);
        }
        
        if (newRange[0] && newRange[1]) {
            triggerChange({
                dateMode: 'range',
                startDate: newRange[0].format('YYYY-MM-DD'),
                endDate: newRange[1].format('YYYY-MM-DD')
            });
        }
    };

    const handleEndDateChange = (date: Dayjs | null) => {
        const newRange: [Dayjs | null, Dayjs | null] = [rangeDates[0], date];
        setRangeDates(newRange);
        
        if (newRange[0] && newRange[1]) {
            triggerChange({
                dateMode: 'range',
                startDate: newRange[0].format('YYYY-MM-DD'),
                endDate: newRange[1].format('YYYY-MM-DD')
            });
        }
    };

    const handleRecurringChange = () => {
        // Build rule
        const rule = {
            frequency: freq,
            interval: interval
        };
        triggerChange({
            dateMode: 'recurring',
            startDate: singleDate?.format('YYYY-MM-DD') || dayjs().format('YYYY-MM-DD'), // Default start today
            recurringRule: rule
        });
    };

    // Render summary text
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
        
        return <Text type="secondary">无日期</Text>;
    };

    // Extract content to avoid re-rendering issues
    const datePickerContent = useMemo(() => (
        <div style={{ width: 320 }}>
            <Tabs
                activeKey={internalMode}
                onChange={(k) => handleModeChange(k as DateMode)}
                items={[
                    {
                        key: 'single',
                        label: '单日',
                        children: (
                            <div style={{ padding: '8px 0' }}>
                                <DatePicker 
                                    value={singleDate} 
                                    onChange={handleSingleDateChange} 
                                    style={{ width: '100%' }} 
                                    placeholder="选择日期"
                                />
                            </div>
                        )
                    },
                    {
                        key: 'range',
                        label: '范围',
                        children: (
                            <div style={{ padding: '8px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span style={{ width: 60 }}>开始:</span>
                                    <DatePicker 
                                        value={rangeDates[0]} 
                                        onChange={handleStartDateChange} 
                                        style={{ flex: 1 }} 
                                        placeholder="开始日期"
                                    />
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span style={{ width: 60 }}>结束:</span>
                                    <DatePicker 
                                        value={rangeDates[1]} 
                                        onChange={handleEndDateChange} 
                                        style={{ flex: 1 }} 
                                        placeholder="结束日期"
                                        disabledDate={(current) => {
                                            return rangeDates[0] ? current.isBefore(rangeDates[0], 'day') : false;
                                        }}
                                    />
                                </div>
                            </div>
                        )
                    },
                    {
                        key: 'recurring',
                        label: '重复',
                        children: (
                            <div style={{ padding: '8px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span>每</span>
                                    <InputNumber min={1} value={interval} onChange={v => setInterval(v || 1)} style={{ width: 60 }} />
                                    <Select value={freq} onChange={setFreq} style={{ flex: 1 }}>
                                        <Option value="daily">天</Option>
                                        <Option value="weekly">周</Option>
                                        <Option value="monthly">月</Option>
                                        <Option value="yearly">年</Option>
                                    </Select>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span>开始于:</span>
                                    <DatePicker 
                                        value={singleDate || dayjs()} 
                                        onChange={(d) => setSingleDate(d)} 
                                        style={{ flex: 1 }} 
                                        allowClear={false}
                                    />
                                </div>
                                <Button type="primary" onClick={handleRecurringChange} block>应用规则</Button>
                            </div>
                        )
                    }
                ]}
            />
        </div>
    ), [internalMode, singleDate, rangeDates, interval, freq]);

    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* Quick Actions */}
            <Space.Compact>
                <Button onClick={() => handleQuickSelect('today')}>今天</Button>
                <Button onClick={() => handleQuickSelect('tomorrow')}>明天</Button>
                <Button onClick={() => handleQuickSelect('none')} icon={<CloseCircleOutlined />} />
            </Space.Compact>

            {/* Advanced Trigger */}
            <Popover
                content={datePickerContent}
                title="日期设置"
                trigger="click"
                open={open}
                onOpenChange={setOpen}
                placement="bottomLeft"
            >
                <Button icon={<CalendarOutlined />}>
                    {renderSummary()}
                </Button>
            </Popover>
        </div>
    );
};

export default TaskDatePicker;
