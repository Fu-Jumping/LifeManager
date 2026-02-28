import React, { useState, useEffect, useMemo } from 'react';
import { Layout, Tabs, Button, List, Card, Progress, Tag, Space, Typography, Tooltip, message, Popconfirm, Calendar, Badge, Modal, Input, InputNumber, Drawer, Empty, Avatar, DatePicker } from 'antd';
import { PlusOutlined, CheckCircleOutlined, CloseCircleOutlined, EditOutlined, DeleteOutlined, BarChartOutlined, FireOutlined, CalendarOutlined, ThunderboltOutlined, ReloadOutlined, UnorderedListOutlined, PlayCircleFilled } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB, updateDB } from '../services/db';
import type { DBData, Habit, HabitRecord } from '../types';
import HabitForm from '../components/HabitForm';
import CustomLoading from '../components/CustomLoading';

const { Content } = Layout;
const { Title, Text } = Typography;
const { TextArea } = Input;

interface HabitTrackerProps {
    onNavigate?: (key: string) => void;
}

const HabitTracker: React.FC<HabitTrackerProps> = ({ onNavigate }) => {
    const [habits, setHabits] = useState<Habit[]>([]);
    const [records, setRecords] = useState<HabitRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedDate, setSelectedDate] = useState<Dayjs>(dayjs());
    const [isFormVisible, setIsFormVisible] = useState(false);
    const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
    const [activeTab, setActiveTab] = useState('dashboard');
    
    // Stats Drawer
    const [statsVisible, setStatsVisible] = useState(false);
    const [selectedStatsHabit, setSelectedStatsHabit] = useState<Habit | null>(null);

    // Fetch data
    const fetchData = async () => {
        setLoading(true);
        try {
            const db = await getDB();
            setHabits(db.habits || []);
            setRecords(db.habitRecords || []);
        } catch (error) {
            console.error('Failed to load habits:', error);
            message.error('加载习惯数据失败');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
            if (!detail?.key) return;

            if (detail.key === 'habits' && Array.isArray(detail.value)) {
                setHabits(detail.value as Habit[]);
            }
            if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
                setRecords(detail.value as HabitRecord[]);
            }
        };

        window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
        return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
    }, []);

    // Helpers
    const isHabitDue = (habit: Habit, date: Dayjs) => {
        if (!habit || !habit.frequency) return false;
        if (habit.archived) return false;
        
        const { type, days, interval } = habit.frequency;
        
        if (type === 'daily') return true;
        
        if (type === 'weekly') {
            // dayjs().day() returns 0 (Sun) to 6 (Sat)
            // our habit days are 1 (Mon) to 7 (Sun)? No, let's assume standard 0-6 or 1-7
            // In Form we used 1-6, 0 for Sun. Consistent with dayjs.
            const day = date.day();
            return days?.includes(day);
        }
        
        if (type === 'monthly') {
            const dateNum = date.date();
            return days?.includes(dateNum);
        }
        
        if (type === 'custom' && interval) {
            // Calculate based on start date? For now, assume always due or need creation date logic
            // Simple logic: Difference in days from creation % interval === 0
            const created = dayjs(habit.createdAt);
            const diff = date.diff(created, 'day');
            return diff % interval === 0;
        }
        
        return false;
    };

    const getRecord = (habitId: string, date: Dayjs) => {
        const dateStr = date.format('YYYY-MM-DD');
        return records.find(r => r.habitId === habitId && r.date === dateStr);
    };

    const calculateStreak = (habitId: string) => {
        // Simple streak calculation: count consecutive days backwards from today
        // This is complex because of frequency (e.g. weekly).
        // For MVP, just count consecutive *due* days that are completed.
        let streak = 0;
        let current = dayjs().subtract(1, 'day'); // Start checking from yesterday
        
        // Check today first
        const todayRecord = getRecord(habitId, dayjs());
        if (todayRecord && todayRecord.completed) {
            streak++;
        }
        
        while (true) {
            const habit = habits.find(h => h.id === habitId);
            if (!habit) break;
            
            if (isHabitDue(habit, current)) {
                const record = getRecord(habitId, current);
                if (record && record.completed) {
                    streak++;
                } else {
                    break;
                }
            }
            current = current.subtract(1, 'day');
            if (streak > 365) break; // Safety break
        }
        return streak;
    };

    // Actions
    
    if (loading) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
                <CustomLoading size={48} />
            </div>
        );
    }

    const handleCheckIn = async (habit: Habit, value?: number) => {
        const dateStr = selectedDate.format('YYYY-MM-DD');
        const existingRecord = getRecord(habit.id, selectedDate);
        
        let newRecord: HabitRecord;
        
        if (existingRecord) {
            // Update
            const newValue = value !== undefined ? value : (existingRecord.completed ? 0 : habit.goal);
            const completed = newValue >= habit.goal;
            
            newRecord = {
                ...existingRecord,
                value: newValue,
                completed
            };
            
            const newRecords = records.map(r => r.id === existingRecord.id ? newRecord : r);
            setRecords(newRecords);
            await updateDB('habitRecords', newRecords);
        } else {
            // Create
            const newValue = value !== undefined ? value : habit.goal;
            const completed = newValue >= habit.goal;
            
            newRecord = {
                id: uuidv4(),
                habitId: habit.id,
                date: dateStr,
                value: newValue,
                completed
            };
            
            const newRecords = [...records, newRecord];
            setRecords(newRecords);
            await updateDB('habitRecords', newRecords);
        }
    };
    
    const handleDeleteHabit = async (id: string) => {
        const newHabits = habits.filter(h => h.id !== id);
        setHabits(newHabits);
        await updateDB('habits', newHabits);
        // Also clean up records? Maybe keep them for history.
        message.success('习惯已删除');
    };
    
    const handleSaveHabit = async (habitData: any) => {
        let newHabits;
        if (habitData.id) {
            newHabits = habits.map(h => h.id === habitData.id ? { ...h, ...habitData } : h);
        } else {
            newHabits = [...habits, { ...habitData, id: uuidv4(), createdAt: new Date().toISOString(), archived: false }];
        }
        setHabits(newHabits);
        await updateDB('habits', newHabits);
        setIsFormVisible(false);
        setEditingHabit(null);
        message.success('保存成功');
    };

    // Render Components
    const renderDashboard = () => {
        const todaysHabits = habits.filter(h => isHabitDue(h, selectedDate));
        
        // Group by time of day
        const grouped = {
            morning: todaysHabits.filter(h => h.timeOfDay === 'morning'),
            afternoon: todaysHabits.filter(h => h.timeOfDay === 'afternoon'),
            evening: todaysHabits.filter(h => h.timeOfDay === 'evening'),
            any: todaysHabits.filter(h => h.timeOfDay === 'any' || !h.timeOfDay),
        };
        
        const renderHabitCard = (habit: Habit) => {
            const record = getRecord(habit.id, selectedDate);
            const isCompleted = record?.completed;
            const streak = calculateStreak(habit.id);
            
            return (
                <Card 
                    key={habit.id}
                    hoverable
                    style={{ marginBottom: 16, borderRadius: 12, borderLeft: `6px solid ${habit.color || 'var(--color-primary)'}`, background: 'var(--color-bg-subtle)' }}
                    styles={{ body: { padding: '16px 24px' } }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flex: 1 }}>
                            <div 
                                onClick={() => handleCheckIn(habit)}
                                style={{ 
                                    cursor: 'pointer',
                                    width: 32, 
                                    height: 32, 
                                    borderRadius: '50%', 
                                    border: `2px solid ${isCompleted ? '#52c41a' : 'var(--color-border)'}`,
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    justifyContent: 'center',
                                    background: isCompleted ? 'rgba(82, 196, 26, 0.1)' : 'transparent',
                                    transition: 'all 0.3s'
                                }}
                            >
                                {isCompleted && <CheckCircleOutlined style={{ color: '#52c41a', fontSize: 20 }} />}
                            </div>
                            
                            <div style={{ flex: 1 }} onClick={() => { setSelectedStatsHabit(habit); setStatsVisible(true); }}>
                                <Text strong style={{ fontSize: 16, textDecoration: isCompleted ? 'line-through' : 'none', color: isCompleted ? 'var(--color-text-tertiary)' : 'var(--color-text-main)' }}>
                                    {habit.title}
                                </Text>
                                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                                    <Tag icon={<FireOutlined />} color={streak > 0 ? "orange" : "default"}>{streak} 天连击</Tag>
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                        目标: {habit.goal} {habit.unit}
                                    </Text>
                                </div>
                            </div>
                        </div>
                        
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                            {habit.type !== 'boolean' && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    {habit.type === 'time' && (
                                        <Tooltip title="开始专注">
                                            <Button 
                                            shape="circle" 
                                            size="small" 
                                            icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} 
                                            onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (localStorage.getItem('focus_active') === '1') {
                                                        message.warning('请先结束当前专注');
                                                        return;
                                                    }
                                                    localStorage.setItem('pendingFocusHabitId', habit.id);
                                                    onNavigate?.('3'); // Navigate to FocusTimer
                                                }}
                                            />
                                        </Tooltip>
                                    )}
                                    <Button 
                                        shape="circle" 
                                        size="small" 
                                        icon={<PlusOutlined />} 
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            const currentVal = record?.value || 0;
                                            handleCheckIn(habit, currentVal + 1);
                                        }}
                                    />
                                    <Text>{record?.value || 0} / {habit.goal}</Text>
                                </div>
                            )}
                            <Button type="text" icon={<BarChartOutlined />} onClick={() => { setSelectedStatsHabit(habit); setStatsVisible(true); }} />
                        </div>
                    </div>
                </Card>
            );
        };
        
        return (
            <div style={{ maxWidth: 800, margin: '0 auto' }}>
                <div style={{ marginBottom: 24, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Space>
                        <Button icon={<CalendarOutlined />} onClick={() => {
                            setSelectedDate(dayjs());
                        }}>今天</Button>
                        <DatePicker value={selectedDate} onChange={(date) => {
                            if (date) setSelectedDate(date);
                        }} allowClear={false} />
                    </Space>
                </div>
                
                {Object.entries(grouped).map(([key, list]) => (
                    list.length > 0 && (
                        <div key={key} style={{ marginBottom: 24 }}>
                            <Title level={5} style={{ color: '#8c8c8c', marginBottom: 12 }}>
                                {key === 'morning' ? '☀️ 上午' : key === 'afternoon' ? '☕ 下午' : key === 'evening' ? '🌙 晚上' : '📅 全天'}
                            </Title>
                            {list.map(renderHabitCard)}
                        </div>
                    )
                ))}
                
                {todaysHabits.length === 0 && (
                    <Empty description="今天没有安排习惯任务，去添加一个吧！" />
                )}
            </div>
        );
    };

    const renderManage = () => {
        return (
            <div style={{ maxWidth: 800, margin: '0 auto' }}>
                <List
                    dataSource={habits}
                    renderItem={habit => (
                        <List.Item
                            actions={[
                                <Button type="text" icon={<EditOutlined />} onClick={() => { setEditingHabit(habit); setIsFormVisible(true); }}>编辑</Button>,
                                <Popconfirm title="确定删除吗？" onConfirm={() => handleDeleteHabit(habit.id)}>
                                    <Button type="text" danger icon={<DeleteOutlined />}>删除</Button>
                                </Popconfirm>
                            ]}
                        >
                            <List.Item.Meta
                                avatar={<Avatar style={{ backgroundColor: habit.color }}>{habit.icon || habit.title[0]}</Avatar>}
                                title={<Text strong>{habit.title}</Text>}
                                description={
                                    <Space>
                                        <Tag>{habit.type === 'boolean' ? '打卡' : habit.type === 'count' ? '计数' : '计时'}</Tag>
                                        <Tag>{habit.frequency?.type === 'daily' ? '每天' : habit.frequency?.type === 'weekly' ? '每周' : habit.frequency?.type === 'monthly' ? '每月' : '自定义'}</Tag>
                                        <Text type="secondary">目标: {habit.goal} {habit.unit}</Text>
                                    </Space>
                                }
                            />
                        </List.Item>
                    )}
                />
            </div>
        );
    };

    const renderStatsDrawer = () => {
        if (!selectedStatsHabit) return null;
        
        const habitRecords = records.filter(r => r.habitId === selectedStatsHabit.id);
        
        return (
            <Drawer
                title={selectedStatsHabit.title}
                width={500}
                onClose={() => setStatsVisible(false)}
                open={statsVisible}
            >
                <div style={{ marginBottom: 24 }}>
                    <Card>
                        <div style={{ display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
                            <div>
                                <Title level={2} style={{ margin: 0, color: 'var(--color-primary)' }}>{calculateStreak(selectedStatsHabit.id)}</Title>
                                <Text type="secondary">当前连击</Text>
                            </div>
                            <div>
                                <Title level={2} style={{ margin: 0, color: '#52c41a' }}>{habitRecords.filter(r => r.completed).length}</Title>
                                <Text type="secondary">累计打卡</Text>
                            </div>
                        </div>
                    </Card>
                </div>
                
                <div style={{ marginBottom: 24 }}>
                    <Title level={5}>打卡日历</Title>
                    <div style={{ border: '1px solid var(--color-border-light)', borderRadius: 8, padding: 8 }}>
                        <Calendar 
                            fullscreen={false} 
                            dateFullCellRender={(date) => {
                                const record = getRecord(selectedStatsHabit.id, date);
                                const isCompleted = record?.completed;
                                return (
                                    <div style={{ 
                                        height: '100%', 
                                        display: 'flex', 
                                        alignItems: 'center', 
                                        justifyContent: 'center',
                                        background: isCompleted ? `${selectedStatsHabit.color}30` : 'transparent',
                                        borderRadius: 4
                                    }}>
                                        <Text style={{ color: isCompleted ? selectedStatsHabit.color : 'inherit' }}>{date.date()}</Text>
                                    </div>
                                );
                            }}
                        />
                    </div>
                </div>
                
                <div>
                    <Title level={5}>最近记录</Title>
                    <List
                        dataSource={[...habitRecords].sort((a, b) => dayjs(b.date).valueOf() - dayjs(a.date).valueOf()).slice(0, 10)}
                        renderItem={item => (
                            <List.Item>
                                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                                    <Text>{item.date}</Text>
                                    <Tag color={item.completed ? 'green' : 'red'}>
                                        {item.completed ? '完成' : '未完成'} ({item.value} {selectedStatsHabit.unit})
                                    </Tag>
                                </div>
                            </List.Item>
                        )}
                    />
                </div>
            </Drawer>
        );
    };

    return (
        <Layout style={{ height: '100%', background: 'var(--color-bg-container)', borderRadius: 16, overflow: 'hidden' }}>
            <Content style={{ padding: '24px', overflowY: 'auto' }}>
                <Tabs 
                    activeKey={activeTab} 
                    onChange={setActiveTab}
                    tabBarExtraContent={
                        <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingHabit(null); setIsFormVisible(true); }}>
                            新建习惯
                        </Button>
                    }
                    items={[
                        { label: <span><CheckCircleOutlined />今日打卡</span>, key: 'dashboard', children: renderDashboard() },
                        { label: <span><UnorderedListOutlined />习惯管理</span>, key: 'manage', children: renderManage() },
                    ]}
                />
            </Content>
            
            <HabitForm
                visible={isFormVisible}
                onCancel={() => { setIsFormVisible(false); setEditingHabit(null); }}
                onSave={handleSaveHabit}
                initialValues={editingHabit}
            />
            
            {renderStatsDrawer()}
        </Layout>
    );
};

export default HabitTracker;
