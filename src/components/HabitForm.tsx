import React, { useEffect, useRef, useState } from 'react';
import { Form, InputNumber, Select } from 'antd';
import type { Habit } from '../types';
import PcColorSwatchField from './PcDialogControls';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import { DSButton, DSInput, DSSegmented } from './design-system';

interface HabitFormProps {
    visible: boolean;
    onCancel: () => void;
    onSave: (habit: Omit<Habit, 'id' | 'createdAt' | 'archived'> & { id?: string }) => void | Promise<void>;
    initialValues?: Habit | null;
}

const { Option } = Select;

const TIME_OF_DAY_OPTIONS: Array<{ value: 'any' | 'morning' | 'afternoon' | 'evening'; label: string }> = [
    { value: 'any', label: '任意' },
    { value: 'morning', label: '上午' },
    { value: 'afternoon', label: '下午' },
    { value: 'evening', label: '晚上' },
];

const TimeOfDaySegmented: React.FC<{
    value?: 'any' | 'morning' | 'afternoon' | 'evening';
    onChange?: (value: 'any' | 'morning' | 'afternoon' | 'evening') => void;
}> = ({ value = 'any', onChange }) => (
    <DSSegmented
        options={TIME_OF_DAY_OPTIONS}
        value={value}
        onChange={(next) => onChange?.(next)}
        fixedWidth
        aria-label="建议时段"
        className="habit-form__time-of-day"
        data-testid="habit-form-time-of-day-switch"
    />
);

const HabitForm: React.FC<HabitFormProps> = ({ visible, onCancel, onSave, initialValues }) => {
    const [form] = Form.useForm();
    const [submitting, setSubmitting] = useState(false);
    const submittingRef = useRef(false);
    const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

    useEffect(() => {
        if (visible) {
            submittingRef.current = false;
            setSubmitting(false);
            form.resetFields();
            if (initialValues) {
                form.setFieldsValue({
                    ...initialValues,
                    timeOfDay: initialValues.timeOfDay ?? 'any',
                    color: initialValues.color ?? '#10b981',
                    frequencyType: initialValues.frequency?.type ?? 'daily',
                    frequencyDays: initialValues.frequency?.days,
                    frequencyInterval: initialValues.frequency?.interval,
                });
            } else {
                form.setFieldsValue({
                    type: 'boolean',
                    goal: 1,
                    unit: '次',
                    frequencyType: 'daily',
                    frequencyDays: undefined,
                    frequencyInterval: undefined,
                    timeOfDay: 'any',
                    color: '#10b981'
                });
            }
        } else {
            submittingRef.current = false;
            setSubmitting(false);
        }
    }, [visible, initialValues, form]);

    const handleOk = async () => {
        if (submittingRef.current) return;
        let values: Record<string, any>;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }

        submittingRef.current = true;
        setSubmitting(true);
        try {
            const frequencyType = values.frequencyType as Habit['frequency']['type'];
            const habitData = {
                title: typeof values.title === 'string' ? values.title.trim() : values.title,
                type: values.type,
                goal: values.type === 'boolean' ? 1 : values.goal,
                unit: typeof values.unit === 'string' ? values.unit.trim() : (values.unit ?? ''),
                frequency: {
                    type: frequencyType,
                    days: frequencyType === 'weekly' || frequencyType === 'monthly' ? values.frequencyDays : undefined,
                    interval: frequencyType === 'custom' ? values.frequencyInterval : undefined,
                },
                timeOfDay: values.timeOfDay,
                color: typeof values.color === 'string' ? values.color : values.color?.toHexString?.() ?? '#10b981',
                icon: values.icon,
                id: initialValues?.id
            };
            await onSave(habitData);
        } catch {
            // 保留弹窗与已填表单内容，由外层提示保存失败
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    // Preset colors
    const PRESET_COLORS = [
        { color: '#1677ff', name: '晴空蓝' },
        { color: '#52c41a', name: '青草绿' },
        { color: '#faad14', name: '琥珀黄' },
        { color: '#f5222d', name: '火焰红' },
        { color: '#722ed1', name: '罗兰紫' },
        { color: '#eb2f96', name: '蔷薇粉' },
        { color: '#13c2c2', name: '碧海青' },
        { color: '#fa8c16', name: '落日橙' },
    ];

    return (
        <PaperModal
            title={initialValues ? "编辑习惯" : "新建习惯"}
            open={visible}
            onClose={onCancel}
            width={600}
            kind="form"
            fixedFooter
            footer={
                <div className="paper-compact-actions">
                    <DSButton intent="solid" mode="secondary" disabled={submitting} onClick={onCancel}>取消</DSButton>
                    <DSButton intent="themed" mode="primary" loading={submitting} disabled={submitting} onClick={() => void handleOk()}>保存</DSButton>
                </div>
            }
        >
            <Form form={form} layout="vertical" className="paper-form-stack">
                <div className="pc-dlg-grid">
                    <div>
                        <Form.Item name="title" label="习惯名称" rules={[{ required: true, whitespace: true, message: '请输入名称' }]}>
                            <DSInput placeholder="例如：早起、阅读、喝水" />
                        </Form.Item>
                    </div>
                    <div>
                         <Form.Item name="color" label="颜色标记">
                            <PcColorSwatchField options={PRESET_COLORS} ariaLabel="习惯颜色标记" />
                        </Form.Item>
                    </div>
                </div>

                <div className="pc-dlg-grid">
                    <div>
                        <Form.Item name="type" label="打卡类型">
                            <Select classNames={selectClassNames} onChange={(value) => {
                                if (value === 'time') {
                                    form.setFieldValue('unit', '分钟');
                                } else if (value === 'count') {
                                    form.setFieldValue('unit', '次');
                                } else {
                                    form.setFields([
                                        { name: 'unit', value: '', errors: [] },
                                        { name: 'goal', value: 1, errors: [] },
                                    ]);
                                }
                            }}>
                                <Option value="boolean">打钩 (是/否)</Option>
                                <Option value="count">计数 (次/个)</Option>
                                <Option value="time">计时 (分钟)</Option>
                            </Select>
                        </Form.Item>
                    </div>
                    <div>
                         <Form.Item noStyle shouldUpdate={(prev, curr) => prev.type !== curr.type}>
                            {({ getFieldValue }) => {
                                const isNumericGoal = getFieldValue('type') === 'count' || getFieldValue('type') === 'time';
                                return (
                                    <Form.Item
                                        name="goal"
                                        label="目标数值"
                                        validateFirst
                                        rules={isNumericGoal ? [
                                            { required: true, message: '请输入目标数值' },
                                            {
                                                validator: async (_, val) => {
                                                    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
                                                        throw new Error('目标数值必须大于 0');
                                                    }
                                                },
                                            },
                                        ] : undefined}
                                    >
                                        <InputNumber min={0} style={{ width: '100%' }} disabled={!isNumericGoal} />
                                    </Form.Item>
                                );
                            }}
                        </Form.Item>
                    </div>
                    <div>
                         <Form.Item noStyle shouldUpdate={(prev, curr) => prev.type !== curr.type}>
                            {({ getFieldValue }) => (
                                <Form.Item name="unit" label="单位">
                                    <DSInput disabled={getFieldValue('type') === 'boolean'} />
                                </Form.Item>
                            )}
                        </Form.Item>
                    </div>
                </div>

                <div className="paper-section-card">
                    <Form.Item label="频率设置" style={{ marginBottom: 0 }}>
                        <div className="pc-dlg-grid">
                            <div>
                            <Form.Item name="frequencyType">
                                <Select
                                    classNames={selectClassNames}
                                    onChange={() => {
                                        form.setFields([
                                            { name: 'frequencyDays', value: undefined, errors: [] },
                                            { name: 'frequencyInterval', value: undefined, errors: [] },
                                        ]);
                                    }}
                                >
                                    <Option value="daily">每日</Option>
                                    <Option value="weekly">每周</Option>
                                    <Option value="monthly">每月</Option>
                                    <Option value="custom">自定义间隔</Option>
                                </Select>
                            </Form.Item>
                            </div>
                            <div>
                            <Form.Item
                                noStyle
                                shouldUpdate={(prev, curr) => prev.frequencyType !== curr.frequencyType}
                            >
                                {({ getFieldValue }) => {
                                    const type = getFieldValue('frequencyType');
                                    if (type === 'weekly') {
                                        return (
                                            <Form.Item
                                                key="weekly-days"
                                                name="frequencyDays"
                                                rules={[{ required: true, type: 'array', min: 1, message: '请至少选择一天' }]}
                                            >
                                                <Select mode="multiple" placeholder="选择周几" classNames={selectClassNames}>
                                                    <Option value={1}>周一</Option>
                                                    <Option value={2}>周二</Option>
                                                    <Option value={3}>周三</Option>
                                                    <Option value={4}>周四</Option>
                                                    <Option value={5}>周五</Option>
                                                    <Option value={6}>周六</Option>
                                                    <Option value={0}>周日</Option>
                                                </Select>
                                            </Form.Item>
                                        );
                                    }
                                    if (type === 'monthly') {
                                        return (
                                            <Form.Item
                                                key="monthly-days"
                                                name="frequencyDays"
                                                rules={[{ required: true, type: 'array', min: 1, message: '请至少选择一个日期' }]}
                                            >
                                                <Select mode="multiple" placeholder="选择日期" classNames={selectClassNames}>
                                                    {Array.from({ length: 31 }, (_, i) => (
                                                        <Option key={i + 1} value={i + 1}>{i + 1}日</Option>
                                                    ))}
                                                </Select>
                                            </Form.Item>
                                        );
                                    }
                                    if (type === 'custom') {
                                        return (
                                            <Form.Item
                                                key="custom-interval"
                                                name="frequencyInterval"
                                                label="每隔几天"
                                                validateFirst
                                                rules={[
                                                    { required: true, message: '请输入间隔天数' },
                                                    {
                                                        validator: async (_, val) => {
                                                            if (typeof val !== 'number' || !Number.isFinite(val) || val < 1) {
                                                                throw new Error('间隔天数必须大于等于 1');
                                                            }
                                                        },
                                                    },
                                                ]}
                                            >
                                                <InputNumber min={0} precision={0} addonAfter="天" />
                                            </Form.Item>
                                        );
                                    }
                                    return null;
                                }}
                            </Form.Item>
                            </div>
                        </div>
                    </Form.Item>
                </div>

                <Form.Item name="timeOfDay" label="建议时段">
                    <TimeOfDaySegmented />
                </Form.Item>
            </Form>
        </PaperModal>
    );
};

export default HabitForm;
