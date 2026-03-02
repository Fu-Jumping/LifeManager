// src/pages/Calendar/components/SemesterConfigModal.tsx
import React, { useState, useEffect } from 'react';
import { Modal, Form, Input, DatePicker, InputNumber, message, Button } from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from '../../../services/db';
import type { Semester } from '../../../types';

interface SemesterConfigModalProps {
    visible: boolean;
    onCancel: () => void;
    onSuccess: () => void;
    currentSemester?: Semester;
}

const SemesterConfigModal: React.FC<SemesterConfigModalProps> = ({ visible, onCancel, onSuccess, currentSemester }) => {
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (visible) {
            if (currentSemester) {
                form.setFieldsValue({
                    name: currentSemester.name,
                    startDate: dayjs(currentSemester.startDate),
                    totalWeeks: currentSemester.totalWeeks
                });
            } else {
                form.resetFields();
                form.setFieldsValue({
                    name: `2025-2026 第一学期`,
                    startDate: dayjs().startOf('week'),
                    totalWeeks: 20
                });
            }
        }
    }, [visible, currentSemester, form]);

    const handleOk = async () => {
        try {
            setLoading(true);
            const values = await form.validateFields();
            
            const db = await getDB();
            let newSemesters = [...db.semesters];

            if (currentSemester) {
                newSemesters = newSemesters.map(s => s.id === currentSemester.id ? {
                    ...s,
                    name: values.name,
                    startDate: values.startDate.format('YYYY-MM-DD'),
                    totalWeeks: values.totalWeeks
                } : s);
            } else {
                // If creating new, unset previous current
                newSemesters = newSemesters.map(s => ({ ...s, isCurrent: false }));
                
                newSemesters.push({
                    id: uuidv4(),
                    name: values.name,
                    startDate: values.startDate.format('YYYY-MM-DD'),
                    totalWeeks: values.totalWeeks,
                    isCurrent: true
                });
            }

            await updateDB('semesters', newSemesters);
            message.success('学期设置已保存');
            onSuccess();
        } catch (error) {
            console.error(error);
            message.error('保存失败');
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
        <Form form={form} component={false} />
        <Modal
            title="学期设置"
            open={visible}
            onOk={handleOk}
            onCancel={onCancel}
            confirmLoading={loading}
        >
            <Form form={form} layout="vertical">
                <Form.Item name="name" label="学期名称" rules={[{ required: true }]}>
                    <Input placeholder="例如：2025-2026 第一学期" />
                </Form.Item>
                <Form.Item name="startDate" label="开学日期 (第一周周一)" rules={[{ required: true }]}>
                    <DatePicker style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item name="totalWeeks" label="总周数" rules={[{ required: true }]}>
                    <InputNumber min={1} max={52} style={{ width: '100%' }} />
                </Form.Item>
            </Form>
        </Modal>
        </>
    );
};

export default SemesterConfigModal;
