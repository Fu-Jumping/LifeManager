// src/pages/Calendar/components/WeeklyReviewModal.tsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Modal, Button, Typography, Space, Row, Col, Statistic, Card, message, Tabs, Divider, Tooltip } from 'antd';
import { DownloadOutlined, SaveOutlined, CheckCircleOutlined, FireOutlined, ClockCircleOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import html2canvas from 'html2canvas';
import { getDB, updateDB } from '../../../services/db';
import type { DBData, WeeklyReview, Task, HabitRecord, FocusLog } from '../../../types';
import MarkdownEditor from '../../../components/MarkdownEditor';
import { formatDuration } from '../../../utils/timeUtils';

const { Title, Text } = Typography;

interface WeeklyReviewModalProps {
    visible: boolean;
    onCancel: () => void;
    startDate: dayjs.Dayjs; // Start of the week (Monday)
    endDate: dayjs.Dayjs;   // End of the week (Sunday)
}

const WeeklyReviewModal: React.FC<WeeklyReviewModalProps> = ({ visible, onCancel, startDate, endDate }) => {
    const [data, setData] = useState<DBData | null>(null);
    const [content, setContent] = useState('');
    const [nextWeekPlan, setNextWeekPlan] = useState('');
    const [reviewId, setReviewId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const exportRef = useRef<HTMLDivElement>(null);

    const startStr = startDate.format('YYYY-MM-DD');
    const endStr = endDate.format('YYYY-MM-DD');

    useEffect(() => {
        if (visible) {
            loadData();
        }
    }, [visible, startStr]);

    const loadData = async () => {
        try {
            setLoading(true);
            const dbData = await getDB();
            setData(dbData);

            // Check if review exists
            const existingReview = dbData.weeklyReviews?.find(r => r.startDate === startStr);
            if (existingReview) {
                setReviewId(existingReview.id);
                setContent(existingReview.content);
                setNextWeekPlan(existingReview.nextWeekPlan || '');
            } else {
                setReviewId(null);
                setContent('');
                setNextWeekPlan('');
            }
        } catch (error) {
            console.error(error);
            message.error('数据加载失败');
        } finally {
            setLoading(false);
        }
    };

    const stats = useMemo(() => {
        if (!data) return { focusTime: 0, completedTasks: 0, completionRate: 0, habitCount: 0 };

        // 1. Focus Time
        const weekLogs = data.focusLogs.filter(l => l.date >= startStr && l.date <= endStr);
        const focusTime = weekLogs.reduce((acc, cur) => acc + cur.duration, 0);

        // 2. Tasks
        // Filter tasks that were completed/updated in this week OR planDate is in this week
        // A simplified approach: count tasks with planDate in this week that are completed
        // OR tasks completed this week (using updatedAt as proxy if status is completed)
        const weekTasks = data.tasks.filter(t => {
            const date = t.startDate || t.planDate;
            if (!date) return false;
            return date >= startStr && date <= endStr;
        });
        const completedTasks = weekTasks.filter(t => t.status === 'completed').length;
        const totalTasks = weekTasks.length;
        const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

        // 3. Habits
        const weekHabitRecords = data.habitRecords.filter(r => r.date >= startStr && r.date <= endStr && r.completed);
        const habitCount = weekHabitRecords.length;

        return { focusTime, completedTasks, completionRate, habitCount, totalTasks };
    }, [data, startStr, endStr]);

    const handleSave = async () => {
        if (!data) return;
        try {
            setLoading(true);
            const now = new Date().toISOString();
            const newReview: WeeklyReview = {
                id: reviewId || uuidv4(),
                startDate: startStr,
                endDate: endStr,
                content,
                nextWeekPlan,
                statsSnapshot: {
                    totalFocusMinutes: stats.focusTime,
                    completedTasks: stats.completedTasks,
                    completionRate: stats.completionRate
                },
                createdAt: reviewId ? (data.weeklyReviews.find(r => r.id === reviewId)?.createdAt || now) : now,
                updatedAt: now
            };

            let newReviews = [...(data.weeklyReviews || [])];
            if (reviewId) {
                newReviews = newReviews.map(r => r.id === reviewId ? newReview : r);
            } else {
                newReviews.push(newReview);
            }

            await updateDB('weeklyReviews', newReviews);
            setReviewId(newReview.id);
            message.success('保存成功');
            
            // Generate Next Week Tasks if plan is present
            if (nextWeekPlan.trim()) {
                const lines = nextWeekPlan.split('\n').filter(l => l.trim());
                if (lines.length > 0) {
                    const nextMonday = endDate.add(1, 'day').format('YYYY-MM-DD');
                    const newTasks: Task[] = lines.map(line => ({
                        id: uuidv4(),
                        title: line.replace(/^[-*]\s/, ''), // Remove markdown list marker
                        status: 'todo',
                        startDate: nextMonday,
                        planDate: nextMonday,
                        dateMode: 'single',
                        isDailyPlan: false,
                        timeSpent: 0,
                        createdAt: now,
                        updatedAt: now
                    }));
                    
                    // Ask user before adding? Or just add. Let's just add for convenience.
                    const updatedTasks = [...data.tasks, ...newTasks];
                    await updateDB('tasks', updatedTasks);
                    message.info(`已自动创建 ${newTasks.length} 个下周待办`);
                }
            }
            
        } catch (error) {
            console.error(error);
            message.error('保存失败');
        } finally {
            setLoading(false);
        }
    };

    const handleExport = async () => {
        if (!dayjs().isSame(endDate, 'day')) {
            message.warning('仅在本周最后一天可导出');
            return;
        }
        if (!exportRef.current) return;
        try {
            const canvas = await html2canvas(exportRef.current, {
                useCORS: true,
                scale: 2,
                backgroundColor: '#ffffff'
            });
            const url = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.download = `WeeklyReview-${startStr}.png`;
            link.href = url;
            link.click();
            message.success('导出成功');
        } catch (error) {
            console.error(error);
            message.error('导出失败');
        }
    };

    const formatDurationText = (minutes: number) => {
        const d = formatDuration(minutes);
        return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
    };
    const formattedFocusTime = formatDurationText(stats.focusTime);
    const canExport = dayjs().isSame(endDate, 'day');

    return (
        <Modal
            open={visible}
            onCancel={onCancel}
            width={900}
            title={null}
            footer={null}
            style={{ top: 20 }}
            styles={{ body: { padding: 0, overflow: 'hidden', borderRadius: 8 } }}
        >
            <div style={{ display: 'flex', height: '80vh' }}>
                {/* Left: Content & Edit */}
                <div style={{ flex: 1, padding: 24, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                        <div>
                            <Title level={3} style={{ margin: 0 }}>本周总结</Title>
                            <Text type="secondary">{startDate.format('MM.DD')} - {endDate.format('MM.DD')}</Text>
                        </div>
                        <Space>
                            <Button icon={<SaveOutlined />} type="primary" onClick={handleSave} loading={loading}>保存</Button>
                            <Tooltip title={canExport ? '导出图片' : `仅在本周最后一天（${endDate.format('MM.DD')}）可导出`}>
                                <span>
                                    <Button icon={<DownloadOutlined />} onClick={handleExport} disabled={!canExport}>导出图片</Button>
                                </span>
                            </Tooltip>
                        </Space>
                    </div>

                    <Tabs
                        defaultActiveKey="review"
                        items={[
                            {
                                key: 'review',
                                label: '本周复盘',
                                children: (
                                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                                        <MarkdownEditor
                                            value={content}
                                            onChange={val => setContent(val || '')}
                                            placeholder="记录本周的成就、反思与感悟..."
                                            height={400}
                                        />
                                    </div>
                                )
                            },
                            {
                                key: 'plan',
                                label: '下周计划',
                                children: (
                                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                                        <Text type="secondary" style={{ marginBottom: 8 }}>输入下周重点事项（每行一个），保存时将自动添加到下周一的待办列表中。</Text>
                                        <MarkdownEditor
                                            value={nextWeekPlan}
                                            onChange={val => setNextWeekPlan(val || '')}
                                            placeholder="- 完成英语作业\n- 预习高数"
                                            height={400}
                                        />
                                    </div>
                                )
                            }
                        ]}
                    />
                </div>

                {/* Right: Preview / Export Area (Hidden from view but used for generation, or shown as sidebar) */}
                {/* Let's show it as a sidebar preview */}
                <div 
                    style={{ 
                        width: 350, 
                        background: '#f9fafb', 
                        borderLeft: '1px solid #f0f0f0', 
                        overflowY: 'auto',
                        padding: 24
                    }}
                >
                    <div ref={exportRef} style={{ background: 'white', padding: 24, borderRadius: 16, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                        <div style={{ textAlign: 'center', marginBottom: 24 }}>
                            <div style={{ fontSize: 12, color: '#999', letterSpacing: 2, marginBottom: 4 }}>WEEKLY REVIEW</div>
                            <Title level={4} style={{ margin: 0 }}>本周总结</Title>
                            <Text type="secondary" style={{ fontSize: 12 }}>{startDate.format('YYYY.MM.DD')} - {endDate.format('MM.DD')}</Text>
                        </div>

                        <Row gutter={[12, 12]} style={{ marginBottom: 24 }}>
                            <Col span={12}>
                                <div style={{ background: '#eff6ff', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <ClockCircleOutlined style={{ fontSize: 20, color: '#10B981', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: '#1f2937' }}>
                                        {formattedFocusTime}
                                    </div>
                                    <div style={{ fontSize: 10, color: '#6b7280' }}>专注时长</div>
                                </div>
                            </Col>
                            <Col span={12}>
                                <div style={{ background: '#ecfdf5', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <CheckCircleOutlined style={{ fontSize: 20, color: '#10b981', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: '#1f2937' }}>
                                        {stats.completionRate}%
                                    </div>
                                    <div style={{ fontSize: 10, color: '#6b7280' }}>任务完成率</div>
                                </div>
                            </Col>
                            <Col span={24}>
                                <div style={{ background: '#fff7ed', padding: 12, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                                    <FireOutlined style={{ fontSize: 20, color: '#f59e0b' }} />
                                    <div>
                                        <div style={{ fontSize: 16, fontWeight: 'bold', color: '#1f2937' }}>{stats.habitCount} 次</div>
                                        <div style={{ fontSize: 10, color: '#6b7280' }}>习惯打卡</div>
                                    </div>
                                </div>
                            </Col>
                        </Row>

                        <Divider dashed style={{ borderColor: '#e5e7eb' }} />

                        <div style={{ marginBottom: 24 }}>
                            <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: '#374151', display: 'flex', alignItems: 'center' }}>
                                <span style={{ width: 4, height: 16, background: '#10B981', borderRadius: 2, marginRight: 8 }}></span>
                                复盘记录
                            </div>
                            <div className="markdown-body" style={{ fontSize: 13, color: '#4b5563', lineHeight: 1.6 }}>
                                {content ? (
                                    <div dangerouslySetInnerHTML={{ __html:  
                                        // Simple render for preview, or use a proper markdown renderer if available
                                        // For now just displaying text with simple formatting
                                        content.split('\n').map((line, i) => <p key={i} style={{ margin: '4px 0' }}>{line}</p>) 
                                    }} />
                                ) : (
                                    <Text type="secondary" italic>暂无内容</Text>
                                )}
                            </div>
                        </div>

                        {nextWeekPlan && (
                            <div style={{ marginBottom: 24 }}>
                                <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: '#374151', display: 'flex', alignItems: 'center' }}>
                                    <span style={{ width: 4, height: 16, background: '#10b981', borderRadius: 2, marginRight: 8 }}></span>
                                    下周计划
                                </div>
                                <div style={{ fontSize: 13, color: '#4b5563' }}>
                                    {nextWeekPlan.split('\n').map((line, i) => (
                                        <div key={i} style={{ display: 'flex', alignItems: 'start', marginBottom: 4 }}>
                                            <span style={{ marginRight: 8, color: '#9ca3af' }}>•</span>
                                            <span>{line.replace(/^[-*]\s/, '')}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ textAlign: 'center', marginTop: 32 }}>
                            <Space align="center" size={8}>
                                <img src="/icon.ico" width={20} height={20} style={{ borderRadius: 4 }} />
                                <span style={{ fontSize: 12, fontWeight: 600, color: '#1f2937' }}>LifeManager</span>
                            </Space>
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
};

export default WeeklyReviewModal;
