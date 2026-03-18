// src/pages/Calendar/components/CourseEditModal.tsx
import React, { useState, useEffect } from 'react';
import { Modal, Form, Input, Select, TimePicker, Button, InputNumber, Radio, Space, Tag, Popconfirm, message } from 'antd';
import { PlusOutlined, MinusCircleOutlined, DeleteOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from '../../../services/db';
import type { Course, CourseSchedule } from '../../../types';

const { Option } = Select;

interface CourseEditModalProps {
    visible: boolean;
    onCancel: () => void;
    onSuccess: () => void;
    course?: Course | null;
}

const CourseEditModal: React.FC<CourseEditModalProps> = ({ visible, onCancel, onSuccess, course }) => {
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const initForm = async () => {
            if (visible) {
                if (course) {
                    form.setFieldsValue({
                        name: course.name,
                        teacher: course.teacher,
                        color: course.color,
                        defaultLocation: course.defaultLocation,
                        schedule: course.schedule.map(s => {
                            const parts = (s.location || '').split(' ');
                            let locationBuilding = '';
                            let locationRoom = s.location || '';
                            if (parts.length >= 2) {
                                locationBuilding = parts[0];
                                locationRoom = parts.slice(1).join(' ');
                            }

                            return {
                                ...s,
                                timeRange: [dayjs(s.startTime, 'HH:mm'), dayjs(s.endTime, 'HH:mm')],
                                locationBuilding,
                                locationRoom
                            };
                        })
                    });
                } else {
                    form.resetFields();
                    
                    // 获取当前学期设置
                    const db = await getDB();
                    const currentSemester = db.semesters.find(s => s.isCurrent);
                    const defaultEndWeek = currentSemester?.totalWeeks || 20;

                    form.setFieldsValue({
                        color: '#10B981',
                        schedule: [{
                            dayOfWeek: 1,
                            weekType: 'all',
                            startWeek: 1,
                            endWeek: defaultEndWeek
                        }]
                    });
                }
            }
        };
        initForm();
    }, [visible, course, form]);

    const handleOk = async () => {
        try {
            setLoading(true);
            const values = await form.validateFields();
            
            // Transform form values to Course object
            const schedules: CourseSchedule[] = values.schedule.map((s: any) => ({
                id: s.id || uuidv4(),
                dayOfWeek: s.dayOfWeek,
                startTime: s.timeRange[0].format('HH:mm'),
                endTime: s.timeRange[1].format('HH:mm'),
                location: s.locationBuilding || s.locationRoom ? `${s.locationBuilding || ''} ${s.locationRoom || ''}`.trim() : undefined,
                weekType: s.weekType,
                startWeek: s.startWeek,
                endWeek: s.endWeek
            }));

            const courseData = {
                name: values.name,
                teacher: values.teacher,
                color: values.color,
                defaultLocation: values.defaultLocation,
                schedule: schedules,
                updatedAt: new Date().toISOString()
            };

            const db = await getDB();
            let newCourses = [...db.courses];

            if (course) {
                newCourses = newCourses.map(c => c.id === course.id ? { ...c, ...courseData } : c);
                message.success('课程已更新');
            } else {
                const newCourse: Course = {
                    id: uuidv4(),
                    createdAt: new Date().toISOString(),
                    semesterId: db.semesters.find(s => s.isCurrent)?.id || 'default', // Fallback
                    ...courseData
                } as Course;
                newCourses.push(newCourse);
                message.success('课程已创建');
            }

            await updateDB('courses', newCourses);
            onSuccess();
        } catch (error) {
            console.error(error);
            message.error('保存失败');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        if (!course) return;
        try {
            setLoading(true);
            const db = await getDB();
            const newCourses = db.courses.filter(c => c.id !== course.id);
            await updateDB('courses', newCourses);
            message.success('课程已删除');
            onSuccess();
        } catch (error) {
            console.error(error);
            message.error('删除失败');
        } finally {
            setLoading(false);
        }
    };

    const PRESET_COLORS = [
        '#10B981', // 翡翠绿 (保留一个绿色)
        '#f5222d', // 红色
        '#fa8c16', // 橙色
        '#fadb14', // 黄色
        '#1677ff', // 蓝色
        '#722ed1', // 紫色
        '#eb2f96', // 洋红
        '#13c2c2', // 青色 (新增)
        '#a0d911', // 青柠 (新增)
        '#2f54eb', // 极客蓝 (新增)
        '#faad14', // 金色 (新增)
        '#d4380d'  // 火山红 (新增)
    ];

    return (
        <>
        <Form form={form} component={false} />
        <Modal
            title={course ? "编辑课程" : "添加课程"}
            open={visible}
            onOk={handleOk}
            onCancel={onCancel}
            width={700}
            confirmLoading={loading}
            footer={[
                course && (
                    <Popconfirm
                        key="delete"
                        title="确定删除此课程？"
                        onConfirm={handleDelete}
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                    >
                        <Button danger icon={<DeleteOutlined />} style={{ float: 'left' }}>删除</Button>
                    </Popconfirm>
                ),
                <Button key="cancel" onClick={onCancel}>取消</Button>,
                <Button key="submit" type="primary" loading={loading} onClick={handleOk}>保存</Button>
            ]}
        >
            <Form form={form} layout="vertical">
                <div style={{ display: 'flex', gap: 16 }}>
                    <Form.Item name="name" label="课程名称" rules={[{ required: true }]} style={{ flex: 2 }}>
                        <Input placeholder="例如：高等数学" />
                    </Form.Item>
                    <Form.Item name="teacher" label="授课老师" style={{ flex: 1 }}>
                        <Input placeholder="选填" />
                    </Form.Item>
                    <Form.Item name="color" label="颜色" style={{ flex: 1 }}>
                        <Select>
                            {PRESET_COLORS.map(c => (
                                <Option key={c} value={c}>
                                    <div style={{ width: 20, height: 20, background: c, borderRadius: 4 }} />
                                </Option>
                            ))}
                        </Select>
                    </Form.Item>
                </div>
                
                <Form.Item name="defaultLocation" label="默认教室">
                    <Input placeholder="例如：A101" />
                </Form.Item>

                <Form.List name="schedule">
                    {(fields, { add, remove }) => (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {fields.map(({ key, name, ...restField }) => (
                                <div key={key} style={{ 
                                    background: 'var(--color-bg-subtle)', 
                                    padding: 16, 
                                    borderRadius: 8, 
                                    border: '1px solid var(--color-border-light)',
                                    position: 'relative' 
                                }}>
                                    <Space style={{ display: 'flex', marginBottom: 8 }} align="start">
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'dayOfWeek']}
                                            rules={[{ required: true, message: '请选择周几' }]}
                                            style={{ width: 100, marginBottom: 0 }}
                                        >
                                            <Select placeholder="周几">
                                                <Option value={1}>周一</Option>
                                                <Option value={2}>周二</Option>
                                                <Option value={3}>周三</Option>
                                                <Option value={4}>周四</Option>
                                                <Option value={5}>周五</Option>
                                                <Option value={6}>周六</Option>
                                                <Option value={7}>周日</Option>
                                            </Select>
                                        </Form.Item>
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'timeRange']}
                                            rules={[{ required: true, message: '请选择时间' }]}
                                            style={{ width: 200, marginBottom: 0 }}
                                        >
                                            <TimePicker.RangePicker format="HH:mm" />
                                        </Form.Item>
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'location']}
                                            style={{ width: 240, marginBottom: 0 }}
                                        >
                                            <Input.Group compact>
                                                <Form.Item
                                                    name={[name, 'locationBuilding']}
                                                    noStyle
                                                >
                                                    <Input style={{ width: '50%' }} placeholder="教学楼" />
                                                </Form.Item>
                                                <Form.Item
                                                    name={[name, 'locationRoom']}
                                                    noStyle
                                                >
                                                    <Input style={{ width: '50%' }} placeholder="教室" />
                                                </Form.Item>
                                            </Input.Group>
                                        </Form.Item>
                                    </Space>
                                    
                                    <Space align="center" style={{ marginTop: 8 }}>
                                        <span style={{ fontSize: 12, color: '#666' }}>周数：</span>
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'startWeek']}
                                            initialValue={1}
                                            style={{ marginBottom: 0 }}
                                        >
                                            <InputNumber min={1} max={30} size="small" style={{ width: 60 }} />
                                        </Form.Item>
                                        <span>-</span>
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'endWeek']}
                                            initialValue={20}
                                            style={{ marginBottom: 0 }}
                                        >
                                            <InputNumber min={1} max={30} size="small" style={{ width: 60 }} />
                                        </Form.Item>
                                        <Form.Item
                                            {...restField}
                                            name={[name, 'weekType']}
                                            initialValue="all"
                                            style={{ marginBottom: 0, marginLeft: 8 }}
                                        >
                                            <Radio.Group size="small">
                                                <Radio.Button value="all">每周</Radio.Button>
                                                <Radio.Button value="odd">单周</Radio.Button>
                                                <Radio.Button value="even">双周</Radio.Button>
                                            </Radio.Group>
                                        </Form.Item>
                                    </Space>

                                    {fields.length > 1 && (
                                        <Button 
                                            type="text" 
                                            danger 
                                            icon={<MinusCircleOutlined />} 
                                            onClick={() => remove(name)}
                                            style={{ position: 'absolute', top: 8, right: 8 }}
                                        />
                                    )}
                                </div>
                            ))}
                            <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                                添加上课时间
                            </Button>
                        </div>
                    )}
                </Form.List>
            </Form>
        </Modal>
        </>
    );
};

export default CourseEditModal;
