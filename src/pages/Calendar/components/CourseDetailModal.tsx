// src/pages/Calendar/components/CourseDetailModal.tsx
import React, { useState, useMemo } from 'react';
import { Modal, Button, Typography, Space, Input, List, Divider, message, Checkbox } from 'antd';
import { EditOutlined, PlusOutlined, EnvironmentOutlined, ClockCircleOutlined, UserOutlined, FormOutlined, CheckSquareOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { updateDB, getDB } from '../../../services/db';
import type { Course, CourseSchedule, CourseException, Task } from '../../../types';

const { Text, Title, Paragraph } = Typography;
const { TextArea } = Input;

interface CourseDetailModalProps {
    visible: boolean;
    onCancel: () => void;
    course: Course | null;
    schedule: CourseSchedule | null;
    date: string | null; // YYYY-MM-DD
    exceptions: CourseException[];
    tasks?: Task[]; // Pass all tasks to filter
    onEditCourse: (course: Course) => void;
    onAddTask: (date: string, startTime: string, endTime: string) => void;
    onRefresh: () => void;
}

const CourseDetailModal: React.FC<CourseDetailModalProps> = ({ 
    visible, 
    onCancel, 
    course, 
    schedule, 
    date, 
    exceptions,
    tasks = [],
    onEditCourse,
    onAddTask,
    onRefresh
}) => {
    const [isEditingNote, setIsEditingNote] = useState(false);
    const [noteContent, setNoteContent] = useState('');
    const [loading, setLoading] = useState(false);

    const currentNote = useMemo(() => {
        if (!course || !date) return null;
        return exceptions.find(e => 
            e.courseId === course.id && 
            e.originalDate === date && 
            e.type === 'note'
        );
    }, [course, date, exceptions]);

    // Filter tasks for this course session
    const courseTasks = useMemo(() => {
        if (!schedule || !date) return [];
        return tasks.filter(t => {
            const tDate = t.startDate || t.planDate;
            if (tDate !== date) return false;
            if (!t.startTime) return false;
            const [sh, sm] = schedule.startTime.split(':').map(Number);
            const [eh, em] = schedule.endTime.split(':').map(Number);
            const [th, tm] = t.startTime.split(':').map(Number);
            const courseStart = (sh * 60) + sm;
            const courseEnd = (eh * 60) + em;
            const taskStart = (th * 60) + tm;
            return taskStart >= courseStart && taskStart < courseEnd;
        });
    }, [tasks, schedule, date]);

    const handleSaveNote = async () => {
        if (!course || !date) return;
        try {
            setLoading(true);
            const db = await getDB();
            let newExceptions = [...db.courseExceptions];

            if (currentNote) {
                if (!noteContent.trim()) {
                    // Delete if empty
                    newExceptions = newExceptions.filter(e => e.id !== currentNote.id);
                } else {
                    // Update
                    newExceptions = newExceptions.map(e => e.id === currentNote.id ? { ...e, note: noteContent } : e);
                }
            } else if (noteContent.trim()) {
                // Create
                newExceptions.push({
                    id: uuidv4(),
                    courseId: course.id,
                    originalDate: date,
                    type: 'note',
                    note: noteContent
                });
            }

            await updateDB('courseExceptions', newExceptions);
            message.success('备注已保存');
            setIsEditingNote(false);
            onRefresh();
        } catch (error) {
            console.error(error);
            message.error('保存失败');
        } finally {
            setLoading(false);
        }
    };

    const handleTaskCheck = async (taskId: string, checked: boolean) => {
        try {
            const db = await getDB();
            const newTasks = db.tasks.map(t => 
                t.id === taskId ? { ...t, status: (checked ? 'completed' : 'todo') as any, updatedAt: new Date().toISOString() } : t
            );
            await updateDB('tasks', newTasks);
            onRefresh();
        } catch (error) {
            message.error('更新任务状态失败');
        }
    };

    if (!course || !schedule || !date) return null;

    return (
        <Modal
            open={visible}
            onCancel={() => {
                setIsEditingNote(false);
                onCancel();
            }}
            footer={null}
            title={null}
            width={400}
            // Ensure close button doesn't overlap with custom content
            closeIcon={<div style={{ 
                width: 24, 
                height: 24, 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center',
                background: '#f3f4f6',
                borderRadius: '50%',
                color: '#6b7280'
            }}>×</div>}
            styles={{ header: { position: 'absolute', right: 16, top: 16, zIndex: 10 } }}
        >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, paddingRight: 32 }}>
                <div style={{ width: 6, height: 40, background: course.color, borderRadius: 4 }} />
                <div style={{ flex: 1 }}>
                    <Title level={4} style={{ margin: 0 }}>{course.name}</Title>
                    <Text type="secondary">{dayjs(date).format('MM月DD日 dddd')}</Text>
                </div>
                {/* Moved Edit Button to bottom or keep here but ensure no overlap */}
                <Button 
                    icon={<EditOutlined />} 
                    onClick={() => onEditCourse(course)} 
                    type="text"
                    style={{ marginRight: 8 }}
                />
            </div>

            <Space direction="vertical" style={{ width: '100%' }} size={16}>
                <div style={{ display: 'flex', gap: 24 }}>
                    <Space>
                        <ClockCircleOutlined style={{ color: '#999' }} />
                        <Text>{schedule.startTime} - {schedule.endTime}</Text>
                    </Space>
                    <Space>
                        <EnvironmentOutlined style={{ color: '#999' }} />
                        <Text>{schedule.location || course.defaultLocation || '未定地点'}</Text>
                    </Space>
                </div>
                {course.teacher && (
                    <Space>
                        <UserOutlined style={{ color: '#999' }} />
                        <Text>{course.teacher}</Text>
                    </Space>
                )}

                <Divider style={{ margin: '8px 0' }} />

                {/* Note Section */}
                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <Space>
                            <FormOutlined />
                            <Text strong>本节备注</Text>
                        </Space>
                        {!isEditingNote && (
                            <Button 
                                type="link" 
                                size="small" 
                                onClick={() => {
                                    setNoteContent(currentNote?.note || '');
                                    setIsEditingNote(true);
                                }}
                            >
                                {currentNote ? '修改' : '添加'}
                            </Button>
                        )}
                    </div>
                    
                    {isEditingNote ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <TextArea 
                                rows={3} 
                                value={noteContent} 
                                onChange={e => setNoteContent(e.target.value)}
                                placeholder="输入备注信息..."
                            />
                            <Space style={{ justifyContent: 'flex-end' }}>
                                <Button size="small" onClick={() => setIsEditingNote(false)}>取消</Button>
                                <Button size="small" type="primary" loading={loading} onClick={handleSaveNote}>保存</Button>
                            </Space>
                        </div>
                    ) : (
                        <div style={{ 
                            background: '#f9fafb', 
                            padding: 12, 
                            borderRadius: 8, 
                            minHeight: 40,
                            color: currentNote ? 'inherit' : '#9ca3af',
                            fontStyle: currentNote ? 'normal' : 'italic'
                        }}>
                            {currentNote?.note || '暂无备注'}
                        </div>
                    )}
                </div>

                {/* Task Section */}
                <Divider style={{ margin: '8px 0' }} />
                
                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <Space>
                            <CheckSquareOutlined />
                            <Text strong>课程子任务</Text>
                        </Space>
                    </div>

                    {courseTasks.length > 0 && (
                        <div style={{ marginBottom: 12 }}>
                            {courseTasks.map(task => (
                                <div key={task.id} style={{ 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    padding: '8px 0', 
                                    borderBottom: '1px solid #f0f0f0' 
                                }}>
                                    <Checkbox 
                                        checked={task.status === 'completed'}
                                        onChange={(e) => handleTaskCheck(task.id, e.target.checked)}
                                    />
                                    <div style={{ marginLeft: 8, flex: 1 }}>
                                        <Text delete={task.status === 'completed'}>{task.title}</Text>
                                        <div style={{ fontSize: 12, color: '#999' }}>
                                            {task.startTime} - {task.endTime}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    <Button 
                        type="dashed" 
                        block 
                        icon={<PlusOutlined />} 
                        onClick={() => {
                            if (courseTasks.length >= 2) {
                                message.warning('每节课最多添加2个子任务');
                                return;
                            }
                            onAddTask(date, schedule.startTime, schedule.endTime);
                        }}
                    >
                        添加课程子任务
                    </Button>
                </div>
            </Space>
        </Modal>
    );
};

export default CourseDetailModal;
