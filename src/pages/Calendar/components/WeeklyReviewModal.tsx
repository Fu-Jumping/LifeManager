// src/pages/Calendar/components/WeeklyReviewModal.tsx
import React, { Suspense, lazy, useState, useEffect, useRef, useMemo } from 'react';
import { Modal, Button, Typography, Space, Row, Col, Statistic, Card, Tabs, Divider, Tooltip, List, Checkbox, Popconfirm, App } from 'antd';
import { DownloadOutlined, SaveOutlined, CheckCircleOutlined, FireOutlined, ClockCircleOutlined, PlusOutlined, EditOutlined, DeleteOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import { flushSync } from 'react-dom';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from '../../../services/db';
import { updateDeviceSettings } from '../../../commands/settings';
import { setTaskCompleted, softDeleteTask } from '../../../commands/tasks';
import type { DBData, WeeklyReview, Task, HabitRecord, FocusLog } from '../../../types';
import { getWeeklyProjectCollections } from '../../../services/projectCollections';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_KIND_META, PROJECT_STATUS_META } from '../../../services/projectRules';
import MarkdownEditor from '../../../components/MarkdownEditor';
import { formatDuration, formatWeekday } from '../../../utils/timeUtils';
import { useTheme } from '../../../context/ThemeContext';
import appIconUrl from '../../../assets/logo.ico';
import { captureElementToPngDataUrl } from '../../../utils/exportCapture';
import { normalizeExportDir } from '../../../utils/exportPath';
import { waitForExportContainerReady } from '../../../utils/exportRender';
import { isActiveFocusLog, isActiveHabit, isActiveHabitRecord } from '../../../utils/syncFilters';

const TaskEditModal = lazy(() => import('../../../components/TaskEditModal'));
const TaskInfoModal = lazy(() => import('../../../components/TaskInfoModal'));
const ProgressTaskInfoModal = lazy(() => import('../../../components/ProgressTaskInfoModal'));
const { Title, Text } = Typography;
const dialogFallback = null;

interface WeeklyReviewModalProps {
    visible: boolean;
    onCancel: () => void;
    startDate: dayjs.Dayjs; // Start of the week (Monday)
    endDate: dayjs.Dayjs;   // End of the week (Sunday)
}

type WeeklySummaryExportComponentType = (typeof import('../../../components/WeeklySummaryExport'))['default'];

const WeeklyReviewModal: React.FC<WeeklyReviewModalProps> = ({ visible, onCancel, startDate, endDate }) => {
    const { currentTheme } = useTheme();
    const { message, modal } = App.useApp();
    const [data, setData] = useState<DBData | null>(null);
    const [content, setContent] = useState('');
    const [nextWeekPlan, setNextWeekPlan] = useState('');
    const [reviewId, setReviewId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const exportRef = useRef<HTMLDivElement>(null);
    const weeklySummaryExportComponentRef = useRef<WeeklySummaryExportComponentType | null>(null);
    const [activeExportMode, setActiveExportMode] = useState<'current' | 'last-week' | null>(null);
    
    // View State
    const [currentViewStart, setCurrentViewStart] = useState(startDate);
    
    // Task Management
    const [isTaskModalVisible, setIsTaskModalVisible] = useState(false);
    const [editingTask, setEditingTask] = useState<Task | null>(null);
    const [viewingTask, setViewingTask] = useState<Task | null>(null);

    const startStr = currentViewStart.format('YYYY-MM-DD');
    const endStr = currentViewStart.add(6, 'day').format('YYYY-MM-DD');
    const isReadOnly = currentViewStart.isBefore(startDate, 'day'); // Read-only if viewing past week relative to "Current Week"
    const weeklyProjects = useMemo(
        () => (data ? getWeeklyProjectCollections(data.tasks || [], startStr, endStr) : []),
        [data, endStr, startStr],
    );

    useEffect(() => {
        if (visible) {
            // Reset view to current week when opening
            setCurrentViewStart(startDate);
        }
    }, [visible, startDate]);

    useEffect(() => {
        if (visible) {
            loadData();
        }
    }, [visible, startStr]); // Reload when view changes

    const loadData = async () => {
        try {
            setLoading(true);
            const dbData = await getDB();
            setData(dbData);

            // Check if review exists for current VIEW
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
        if (!data) return { 
            focusTime: 0, 
            completedTasks: 0, 
            completionRate: 0, 
            habitCount: 0,
            avgFocus: 0,
            dailyFocus: [],
            tagDistribution: [],
            habits: []
        };

        // 1. Focus Time
        const weekLogs = data.focusLogs.filter(l => l.date >= startStr && l.date <= endStr && isActiveFocusLog(l));
        const focusTime = weekLogs.reduce((acc, cur) => acc + cur.duration, 0);
        const avgFocus = Math.round(focusTime / 7);

        // Daily Focus Breakdown
        const dailyFocus = [];
        let curr = currentViewStart.clone();
        const viewEnd = currentViewStart.add(6, 'day');
        while (curr.isBefore(viewEnd) || curr.isSame(viewEnd, 'day')) {
            const dateStr = curr.format('YYYY-MM-DD');
            const dayLogs = weekLogs.filter(l => l.date === dateStr);
            const duration = dayLogs.reduce((acc, cur) => acc + cur.duration, 0);
            dailyFocus.push({
                date: dateStr,
                value: duration,
                label: formatWeekday(curr) // Using util to get Mon/Tue/etc.
            });
            curr = curr.add(1, 'day');
        }

        // Tag Distribution
        const tagMap = new Map<string, number>();
        weekLogs.forEach(log => {
            const tag = log.tag || '无标签';
            tagMap.set(tag, (tagMap.get(tag) || 0) + log.duration);
        });
        const tagDistribution = Array.from(tagMap.entries())
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);

        // 2. Tasks
        // Filter tasks that were completed/updated in this week OR planDate is in this week
        // A simplified approach: count tasks with planDate in this week that are completed
        // OR tasks completed this week (using updatedAt as proxy if status is completed)
        const weekTasks = data.tasks.filter(t => {
            if (t.deletedAt || isProjectTask(t)) return false;
            const date = t.startDate || t.planDate;
            if (!date) return false;
            return date >= startStr && date <= endStr;
        });
        const completedTasks = weekTasks.filter(t => t.status === 'completed').length;
        const totalTasks = weekTasks.length;
        const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

        // 3. Habits
        const weekHabitRecords = data.habitRecords.filter(
            r => r.date >= startStr && r.date <= endStr && r.completed && isActiveHabitRecord(r),
        );
        const habitCount = weekHabitRecords.length;

        // 4. Sleep Stats
        const weekSleepRecords = data.sleepRecords?.filter(r => r.date >= startStr && r.date <= endStr) || [];
        const totalSleepRecords = weekSleepRecords.length;
        const avgDuration = totalSleepRecords > 0 
            ? Math.round(weekSleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / totalSleepRecords) 
            : 0;
        const avgQuality = totalSleepRecords > 0
            ? weekSleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / totalSleepRecords
            : 0;

        // Detailed Habit Stats
        const habits = data.habits
            .filter(isActiveHabit)
            .map(h => {
                const completedDays = data.habitRecords.filter(r => 
                    r.habitId === h.id && 
                    r.date >= startStr && 
                    r.date <= endStr && 
                    r.completed &&
                    isActiveHabitRecord(r)
                ).length;
                return {
                    id: h.id,
                    title: h.title,
                    completedDays,
                    goal: h.goal,
                    unit: h.unit,
                    color: h.color
                };
            })
            .sort((a, b) => b.completedDays - a.completedDays); // Sort by most active

        return { 
            focusTime, 
            completedTasks, 
            completionRate, 
            habitCount, 
            totalTasks,
            avgFocus,
            dailyFocus,
            tagDistribution,
            habits,
            sleepStats: {
                avgDuration,
                avgQuality,
                totalRecords: totalSleepRecords
            }
        };
    }, [data, startStr, endStr]);

    // Next Week Tasks Logic
    const nextWeekStart = currentViewStart.add(1, 'week'); // Following week Monday
    const nextWeekEnd = nextWeekStart.add(6, 'day'); // Following week Sunday

    const nextWeekTasks = useMemo(() => {
        if (!data?.tasks) return [];
        return data.tasks.filter(t => {
            if (t.deletedAt) return false;
            // Filter tasks for next week
            // Logic: planDate or startDate falls within next week range
            const d = t.planDate || t.startDate;
            if (!d) return false;
            return d >= nextWeekStart.format('YYYY-MM-DD') && d <= nextWeekEnd.format('YYYY-MM-DD');
        }).sort((a, b) => {
            // Sort by date then status
            const dateA = a.planDate || a.startDate || '';
            const dateB = b.planDate || b.startDate || '';
            if (dateA !== dateB) return dateA.localeCompare(dateB);
            return a.status === 'completed' ? 1 : -1;
        });
    }, [data?.tasks, nextWeekStart, nextWeekEnd]);

    // Computed string for export compatibility
    const nextWeekPlanString = useMemo(() => {
        return nextWeekTasks.map(t => `- [${dayjs(t.planDate || t.startDate).format('MM-DD')}] ${t.title}`).join('\n');
    }, [nextWeekTasks]);

    // Sync nextWeekPlan state with tasks for export persistence if needed, 
    // but primarily we rely on tasks DB. 
    // We update the state just so it's passed to handleSave if we want to snapshot it.
    useEffect(() => {
        setNextWeekPlan(nextWeekPlanString);
    }, [nextWeekPlanString]);

    const handleTaskDelete = async (taskId: string) => {
        if (!data) return;
        await softDeleteTask(taskId);
        loadData(); // Refresh
    };

    const handleTaskStatusChange = async (taskId: string, checked: boolean) => {
        if (!data) return;
        await setTaskCompleted(taskId, checked);
        loadData();
    };

    // Unsaved changes tracking
    const initialContentRef = useRef('');
    
    // Update initial content when loaded
    useEffect(() => {
        if (reviewId) {
            // Wait for content to be set
            initialContentRef.current = content;
        } else {
            initialContentRef.current = '';
        }
    }, [reviewId]); // When reviewId changes (load or save), update baseline

    // Manual update of baseline after save
    const handleSave = async () => {
        if (!data) return;
        try {
            setLoading(true);
            const now = new Date().toISOString();
            // Snapshot the plan string for history
            const newReview: WeeklyReview = {
                id: reviewId || uuidv4(),
                startDate: startStr,
                endDate: endStr,
                content,
                nextWeekPlan: nextWeekPlanString, // Use computed string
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
            initialContentRef.current = content; // Update baseline to current content
            message.success('保存成功');
            
            // Tasks are already saved via their own modal, no need to create from string anymore.
            
        } catch (error) {
            console.error(error);
            message.error('保存失败');
        } finally {
            setLoading(false);
        }
    };

    const handleClose = () => {
        const isDirty = content !== initialContentRef.current;
        if (isDirty && !isReadOnly) {
            const confirmModal = modal.confirm({
                title: '未保存的内容',
                content: '您有未保存的复盘内容，是否保存？',
                okText: '保存并关闭',
                cancelText: '直接关闭',
                closable: true,
                onOk: async () => {
                    await handleSave();
                    onCancel();
                },
                onCancel: (close) => {
                    // Force destroy confirm modal then close parent
                    confirmModal.destroy();
                    onCancel();
                }
            });
        } else {
            onCancel();
        }
    };

    // Last Week Data for Export (only relevant if in current week and not end of week)
    const lastWeekExportData = useMemo(() => {
        if (!data || isReadOnly) return null;
        
        const lastWeekStart = currentViewStart.subtract(1, 'week');
        const lastWeekEnd = lastWeekStart.add(6, 'day');
        const lastWeekStartStr = lastWeekStart.format('YYYY-MM-DD');
        const lastWeekEndStr = lastWeekEnd.format('YYYY-MM-DD');
        
        // 1. Focus Stats
        const logs = data.focusLogs.filter(l => l.date >= lastWeekStartStr && l.date <= lastWeekEndStr && isActiveFocusLog(l));
        const focusTime = logs.reduce((acc, cur) => acc + cur.duration, 0);
        const avgFocus = Math.round(focusTime / 7);
        
        // Daily Focus
        const dailyFocus = [];
        let curr = lastWeekStart.clone();
        while (curr.isBefore(lastWeekEnd) || curr.isSame(lastWeekEnd, 'day')) {
            const dStr = curr.format('YYYY-MM-DD');
            const dLogs = logs.filter(l => l.date === dStr);
            const val = dLogs.reduce((acc, cur) => acc + cur.duration, 0);
            dailyFocus.push({ date: dStr, value: val, label: formatWeekday(curr) });
            curr = curr.add(1, 'day');
        }
        
        // Tag Distribution
        const tagMap = new Map<string, number>();
        logs.forEach(log => {
            const tag = log.tag || '无标签';
            tagMap.set(tag, (tagMap.get(tag) || 0) + log.duration);
        });
        const tagDistribution = Array.from(tagMap.entries())
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);
            
        // Tasks
        const tasks = data.tasks.filter(t => {
            if (t.deletedAt || isProjectTask(t)) return false;
            const d = t.startDate || t.planDate;
            return d && d >= lastWeekStartStr && d <= lastWeekEndStr;
        });
        const completedTasks = tasks.filter(t => t.status === 'completed').length;
        const completionRate = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;
        
        // Habits
        const habits = data.habits.filter(isActiveHabit).map(h => {
            const completedDays = data.habitRecords.filter(r => 
                r.habitId === h.id && 
                r.date >= lastWeekStartStr && 
                r.date <= lastWeekEndStr && 
                r.completed &&
                isActiveHabitRecord(r)
            ).length;
            return {
                id: h.id, title: h.title, completedDays, goal: h.goal, unit: h.unit, color: h.color
            };
        }).sort((a, b) => b.completedDays - a.completedDays);
        
        // Sleep
        const sleepRecords = data.sleepRecords?.filter(r => r.date >= lastWeekStartStr && r.date <= lastWeekEndStr) || [];
        const avgSleepDuration = sleepRecords.length > 0 
            ? Math.round(sleepRecords.reduce((acc, cur) => acc + cur.duration, 0) / sleepRecords.length) 
            : 0;
        const avgSleepQuality = sleepRecords.length > 0
            ? sleepRecords.reduce((acc, cur) => acc + cur.quality, 0) / sleepRecords.length
            : 0;
            
        // Content
        const review = data.weeklyReviews?.find(r => r.startDate === lastWeekStartStr);
        const reviewContent = review?.content || '';
        const nextWeekPlanStr = review?.nextWeekPlan || ''; // Or regenerate? Usually use saved one.
        
        return {
            startDate: lastWeekStartStr,
            endDate: lastWeekEndStr,
            stats: { totalFocus: focusTime, avgFocus, completionRate: `${completionRate}%` },
            dailyFocus,
            tagDistribution,
            habits,
            sleepStats: { avgDuration: avgSleepDuration, avgQuality: avgSleepQuality, totalRecords: sleepRecords.length },
            reviewContent,
            nextWeekPlan: nextWeekPlanStr,
            progressTasks: getWeeklyProjectCollections(data.tasks || [], lastWeekStartStr, lastWeekEndStr)
        };
    }, [data, currentViewStart, isReadOnly]);

    const ensureExportTargetReady = React.useCallback(async (mode: 'current' | 'last-week') => {
        if (!weeklySummaryExportComponentRef.current) {
            const module = await import('../../../components/WeeklySummaryExport');
            weeklySummaryExportComponentRef.current = module.default;
        }

        flushSync(() => {
            setActiveExportMode(mode);
        });

        return waitForExportContainerReady(exportRef);
    }, []);

    const handleExport = async () => {
        // Decide what to export
        const isEndOfWeek = dayjs().isSame(endStr, 'day'); // Today matches view end date
        
        // Logic:
        // 1. If ReadOnly (Past Week): Export Current View.
        // 2. If Current Week:
        //    a. If End of Week: Export Current View.
        //    b. If Not End of Week: Export Last Week (using hidden component).
        
        let filenameDate = `${startStr}_${endStr}`;
        let targetMode: 'current' | 'last-week' = 'current';
        
        if (!isReadOnly && !isEndOfWeek) {
            // "Export Last Week" mode
            if (!lastWeekExportData) {
                message.warning('无法导出上周数据');
                return;
            }
            targetMode = 'last-week';
            filenameDate = `${lastWeekExportData.startDate}_${lastWeekExportData.endDate}`;
        }

        try {
            const exportElement = await ensureExportTargetReady(targetMode);
            const url = await captureElementToPngDataUrl(exportElement, {
                html2canvas: {
                    useCORS: true,
                    scale: 2,
                    backgroundColor: null
                }
            });
            
            if (window.electronAPI?.saveImage) {
                const exportPath = normalizeExportDir(data?.settings?.general?.exportPath);
                const result = await window.electronAPI.saveImage(url, `LifeManager_WeeklyReview_${filenameDate}.png`, exportPath);
                if ((result as any).normalizedDir && exportPath && (result as any).normalizedDir !== exportPath && data?.settings) {
                    const settingsResult = await updateDeviceSettings({
                        general: { exportPath: (result as any).normalizedDir }
                    });
                    setData(prev => prev ? { ...prev, settings: settingsResult.settings } : prev);
                }
                if ((result as any).error) {
                    message.error((result as any).error);
                    return;
                }
                if (!result.canceled) {
                    message.success('导出成功');
                }
            } else {
                const link = document.createElement('a');
                link.download = `LifeManager_WeeklyReview_${filenameDate}.png`;
                link.href = url;
                link.click();
                message.success('导出成功');
            }
        } catch (error) {
            console.error(error);
            message.error('导出失败');
        } finally {
            flushSync(() => {
                setActiveExportMode(null);
            });
        }
    };

    const formatDurationText = (minutes: number) => {
        const d = formatDuration(minutes);
        return d.unit === 'h' ? `${d.value}h` : `${d.value}min`;
    };
    const formattedFocusTime = formatDurationText(stats.focusTime);
    const isCurrentWeek = currentViewStart.isSame(startDate, 'day');
    const isEndOfWeek = dayjs().isSame(endDate, 'day'); // True only if TODAY is Sunday (relative to current week prop)
    // Actually, export button text logic:
    // If viewing Past Week: "导出图片"
    // If viewing Current Week:
    //   If Today is End of Week: "导出图片"
    //   Else: "导出上周总结"
    
    const exportButtonText = useMemo(() => {
        if (isReadOnly) return '导出图片';
        if (isEndOfWeek) return '导出图片';
        return '导出上周总结';
    }, [isReadOnly, isEndOfWeek]);

    const WeeklySummaryExportComponent = weeklySummaryExportComponentRef.current;

    return (
        <Modal
            open={visible}
            onCancel={handleClose}
            width={900}
            title={
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
                    <Button 
                        type="text" 
                        icon={<LeftOutlined />} 
                        onClick={() => setCurrentViewStart(prev => prev.subtract(1, 'week'))}
                    />
                    <span style={{ fontSize: 16, fontWeight: 600 }}>
                        {startStr} ~ {endStr}
                        {isCurrentWeek && <span style={{ fontSize: 12, fontWeight: 400, marginLeft: 8, color: 'var(--color-primary)', background: 'var(--color-bg-subtle)', padding: '2px 8px', borderRadius: 4 }}>本周</span>}
                    </span>
                    <Button 
                        type="text" 
                        icon={<RightOutlined />} 
                        onClick={() => setCurrentViewStart(prev => prev.add(1, 'week'))}
                        disabled={isCurrentWeek}
                    />
                </div>
            }
            footer={null}
            style={{ top: 20 }}
            styles={{ body: { padding: 0, overflow: 'hidden', borderRadius: 8, backgroundColor: 'var(--color-bg-container)' } }}
        >
            <div style={{ display: 'flex', height: '80vh', backgroundColor: 'var(--color-bg-container)' }}>
                {/* Left: Content & Edit */}
                <div style={{ flex: 1, padding: 24, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                        <div>
                            <Title level={3} style={{ margin: 0, color: 'var(--color-text-main)' }}>本周总结</Title>
                            <Text style={{ color: 'var(--color-text-secondary)' }}>{startStr} - {endStr}</Text>
                        </div>
                        <Space>
                            {!isReadOnly && <Button icon={<SaveOutlined />} type="primary" onClick={handleSave} loading={loading}>保存</Button>}
                            <Tooltip title={exportButtonText}>
                                <span>
                                    <Button data-testid="weekly-review-export-button" icon={<DownloadOutlined />} onClick={handleExport}>{exportButtonText}</Button>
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
                                            placeholder={isReadOnly ? "未填写复盘内容" : "记录本周的成就、反思与感悟..."}
                                            height={400}
                                            readOnly={isReadOnly}
                                            collapsibleToolbar={true}
                                        />
                                    </div>
                                )
                            },
                            {
                                key: 'plan',
                                label: '下周计划',
                                children: (
                                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                                        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <Text style={{ color: 'var(--color-text-secondary)' }}>
                                                下周 ({nextWeekStart.format('MM.DD')} - {nextWeekEnd.format('MM.DD')}) 的待办事项。
                                            </Text>
                                            {!isReadOnly && (
                                                <Button 
                                                    type="primary" 
                                                    icon={<PlusOutlined />} 
                                                    onClick={() => {
                                                        setEditingTask(null);
                                                        setIsTaskModalVisible(true);
                                                    }}
                                                >
                                                    新建下周任务
                                                </Button>
                                            )}
                                        </div>
                                        
                                        <div style={{ flex: 1, overflowY: 'auto', border: '1px solid var(--color-border-light)', borderRadius: 8, padding: 8 }}>
                                            <List
                                                dataSource={nextWeekTasks}
                                                locale={{ emptyText: '暂无下周计划' }}
                                                renderItem={item => (
                                                    <List.Item
                                                        actions={!isReadOnly ? [
                                                            <Button 
                                                                type="text" 
                                                                icon={<EditOutlined />} 
                                                                onClick={() => {
                                                                    setEditingTask(item);
                                                                    setIsTaskModalVisible(true);
                                                                }}
                                                            />,
                                                            <Popconfirm title="确定删除吗？" onConfirm={() => handleTaskDelete(item.id)}>
                                                                <Button
                                                                    type="text"
                                                                    danger
                                                                    icon={<DeleteOutlined />}
                                                                    data-testid={`weekly-review-plan-delete-${item.id}`}
                                                                />
                                                            </Popconfirm>
                                                        ] : []}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                                                            <Checkbox 
                                                                checked={item.status === 'completed'} 
                                                                data-testid={`weekly-review-plan-toggle-${item.id}`}
                                                                onChange={e => handleTaskStatusChange(item.id, e.target.checked)}
                                                                style={{ marginRight: 8 }}
                                                                disabled={isReadOnly}
                                                            />
                                                            <div style={{ flex: 1 }}>
                                                                <Text
                                                                    delete={item.status === 'completed'}
                                                                    style={{ cursor: 'pointer' }}
                                                                    onClick={() => setViewingTask(item)}
                                                                >
                                                                    {item.title}
                                                                </Text>
                                                                <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                                                                    {item.planDate || item.startDate} ({dayjs(item.planDate || item.startDate).format('dddd')})
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </List.Item>
                                                )}
                                            />
                                        </div>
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
                        background: 'var(--color-bg-layout)', 
                        borderLeft: '1px solid var(--color-border-light)', 
                        overflowY: 'auto',
                        padding: 24
                    }}
                >
                    <div style={{ background: 'var(--color-bg-container)', padding: 24, borderRadius: 16, boxShadow: '0 4px 12px var(--color-shadow)' }}>
                        <div style={{ textAlign: 'center', marginBottom: 24 }}>
                            <div style={{ fontSize: 12, color: 'var(--color-text-tertiary)', letterSpacing: 2, marginBottom: 4 }}>WEEKLY REVIEW</div>
                            <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)' }}>本周总结</Title>
                            <Text style={{ color: 'var(--color-text-secondary)', fontSize: 12 }}>{startDate.format('YYYY.MM.DD')} - {endDate.format('MM.DD')}</Text>
                        </div>

                        <Row gutter={[12, 12]} style={{ marginBottom: 24 }}>
                            <Col span={12}>
                                <div style={{ background: 'var(--color-bg-layout)', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <ClockCircleOutlined style={{ fontSize: 20, color: '#10B981', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: 'var(--color-text-main)' }}>
                                        {formattedFocusTime}
                                    </div>
                                    <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)' }}>专注时长</div>
                                </div>
                            </Col>
                            <Col span={12}>
                                <div style={{ background: 'var(--color-bg-layout)', padding: 12, borderRadius: 8, textAlign: 'center' }}>
                                    <CheckCircleOutlined style={{ fontSize: 20, color: '#10b981', marginBottom: 8 }} />
                                    <div style={{ fontSize: 20, fontWeight: 'bold', color: 'var(--color-text-main)' }}>
                                        {stats.completionRate}%
                                    </div>
                                    <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)' }}>任务完成率</div>
                                </div>
                            </Col>
                            <Col span={24}>
                                <div style={{ background: 'var(--color-bg-layout)', padding: 12, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                                    <FireOutlined style={{ fontSize: 20, color: '#f59e0b' }} />
                                    <div>
                                        <div style={{ fontSize: 16, fontWeight: 'bold', color: 'var(--color-text-main)' }}>{stats.habitCount} 次</div>
                                        <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)' }}>习惯打卡</div>
                                    </div>
                                </div>
                            </Col>
                        </Row>

                        <Divider dashed style={{ borderColor: 'var(--color-border-light)' }} />

                        <div style={{ marginBottom: 24 }}>
                            <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center' }}>
                                <span style={{ width: 4, height: 16, background: '#10B981', borderRadius: 2, marginRight: 8 }}></span>
                                复盘记录
                            </div>
                            <div className="markdown-body" style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
                                {content ? (
                                    <div>
                                        {content.split('\n').map((line, i) => (
                                            <p key={i} style={{ margin: '4px 0', minHeight: line.trim() ? 'auto' : '1em' }}>
                                                {line}
                                            </p>
                                        ))}
                                    </div>
                                ) : (
                                    <Text type="secondary" italic>暂无内容</Text>
                                )}
                            </div>
                        </div>

                        {nextWeekPlan && (
                            <div style={{ marginBottom: 24 }}>
                                <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center' }}>
                                    <span style={{ width: 4, height: 16, background: '#10b981', borderRadius: 2, marginRight: 8 }}></span>
                                    下周计划
                                </div>
                                <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
                                    {nextWeekPlan.split('\n').map((line, i) => (
                                        <div key={i} style={{ display: 'flex', alignItems: 'start', marginBottom: 4 }}>
                                            <span style={{ marginRight: 8, color: 'var(--color-text-tertiary)' }}>{line.startsWith('- [') ? '•' : ''}</span>
                                            <span>{line.replace(/^- \[\d{2}-\d{2}\]\s/, '').replace(/^[-*]\s/, '')}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {weeklyProjects.length > 0 && (
                            <div style={{ marginBottom: 24 }}>
                                <div style={{ fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: 'var(--color-text-main)', display: 'flex', alignItems: 'center' }}>
                                    <span style={{ width: 4, height: 16, background: '#1677ff', borderRadius: 2, marginRight: 8 }}></span>
                                    本周相关项目
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    {weeklyProjects.map((task) => {
                                        const projectStatus = getProjectStatus(task, endStr);
                                        const statusMeta = PROJECT_STATUS_META[projectStatus];
                                        const kindMeta = PROJECT_KIND_META[getProjectKind(task)];
                                        return (
                                            <div key={task.id} style={{ padding: 12, background: 'var(--color-bg-layout)', borderRadius: 10 }}>
                                                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-main)', marginBottom: 6 }}>
                                                    {task.title}
                                                </div>
                                                <Space size={[6, 6]} wrap>
                                                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{kindMeta.label}</span>
                                                    <span style={{ fontSize: 12, color: 'var(--color-primary)' }}>{statusMeta.label}</span>
                                                    {task.startDate && (
                                                        <span style={{ fontSize: 12, color: 'var(--color-text-tertiary)' }}>
                                                            {task.startDate}{task.endDate ? ` ~ ${task.endDate}` : ''}
                                                        </span>
                                                    )}
                                                </Space>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        <div style={{ textAlign: 'center', marginTop: 32 }}>
                            <Space align="center" size={8}>
                                <img src={appIconUrl} alt="Logo" width={20} height={20} style={{ borderRadius: 4 }} />
                                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-main)' }}>LifeManager</span>
                            </Space>
                        </div>
                    </div>
                </div>
            </div>

            {activeExportMode && WeeklySummaryExportComponent && (
                <div style={{ position: 'absolute', top: -9999, left: -9999, width: 900 }}>
                    <div ref={exportRef}>
                        {activeExportMode === 'last-week' && lastWeekExportData ? (
                            <WeeklySummaryExportComponent
                                {...lastWeekExportData}
                                theme={currentTheme}
                                username={data?.settings?.general?.username || 'User'}
                            />
                        ) : (
                            <WeeklySummaryExportComponent
                                startDate={startStr}
                                endDate={endStr}
                                stats={{
                                    totalFocus: stats.focusTime,
                                    avgFocus: stats.avgFocus,
                                    completionRate: `${stats.completionRate}%`
                                }}
                                dailyFocus={stats.dailyFocus}
                                tagDistribution={stats.tagDistribution}
                                habits={stats.habits}
                                sleepStats={stats.sleepStats}
                                reviewContent={content}
                                nextWeekPlan={nextWeekPlan}
                                progressTasks={weeklyProjects}
                                theme={currentTheme}
                                username={data?.settings?.general?.username || 'User'}
                            />
                        )}
                    </div>
                </div>
            )}
            
            {isTaskModalVisible ? (
                <Suspense fallback={dialogFallback}>
                    <TaskEditModal
                        visible={isTaskModalVisible}
                        task={editingTask}
                        onCancel={() => {
                            setIsTaskModalVisible(false);
                            setEditingTask(null);
                        }}
                        onSuccess={() => {
                            setIsTaskModalVisible(false);
                            setEditingTask(null);
                            loadData(); // Refresh tasks
                        }}
                        initialDate={nextWeekStart.format('YYYY-MM-DD')}
                    />
                </Suspense>
            ) : null}

            {viewingTask ? (
                isProjectTask(viewingTask) ? (
                    <Suspense fallback={dialogFallback}>
                        <ProgressTaskInfoModal
                            open={!!viewingTask}
                            task={viewingTask}
                            onClose={() => setViewingTask(null)}
                            onEdit={(t) => {
                                setViewingTask(null);
                                setEditingTask(t);
                                setIsTaskModalVisible(true);
                            }}
                            onChanged={() => {
                                loadData();
                            }}
                        />
                    </Suspense>
                ) : (
                    <Suspense fallback={dialogFallback}>
                        <TaskInfoModal
                            open={!!viewingTask}
                            task={viewingTask}
                            onClose={() => setViewingTask(null)}
                            onEdit={(t) => {
                                setViewingTask(null);
                                setEditingTask(t);
                                setIsTaskModalVisible(true);
                            }}
                            onChanged={() => {
                                loadData();
                            }}
                        />
                    </Suspense>
                )
            ) : null}
        </Modal>
    );
};


export default WeeklyReviewModal;
