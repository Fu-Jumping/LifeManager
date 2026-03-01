import React, { useEffect } from 'react';
import { Modal, Form, Input, Select, InputNumber, Radio, TimePicker, ColorPicker, Switch, Row, Col } from 'antd';
import type { Habit, HabitType, HabitFrequency } from '../types';

interface HabitFormProps {
    visible: boolean;
    onCancel: () => void;
    onSave: (habit: Omit<Habit, 'id' | 'createdAt' | 'archived'> & { id?: string }) => void;
    initialValues?: Habit | null;
}

const { Option } = Select;

const HabitForm: React.FC<HabitFormProps> = ({ visible, onCancel, onSave, initialValues }) => {
    const [form] = Form.useForm();

    useEffect(() => {
        if (visible) {
            if (initialValues) {
                form.setFieldsValue({
                    ...initialValues,
                    frequencyType: initialValues.frequency.type,
                    frequencyDays: initialValues.frequency.days,
                    frequencyInterval: initialValues.frequency.interval,
                });
            } else {
                form.resetFields();
                form.setFieldsValue({
                    type: 'boolean',
                    goal: 1,
                    unit: '次',
                    frequencyType: 'daily',
                    timeOfDay: 'any',
                    color: '#10b981'
                });
            }
        }
    }, [visible, initialValues, form]);

    const handleOk = async () => {
        try {
            const values = await form.validateFields();
            const habitData = {
                title: values.title,
                type: values.type,
                goal: values.goal,
                unit: values.unit,
                frequency: {
                    type: values.frequencyType,
                    days: values.frequencyDays,
                    interval: values.frequencyInterval
                },
                timeOfDay: values.timeOfDay,
                color: typeof values.color === 'string' ? values.color : values.color.toHexString(),
                icon: values.icon,
                id: initialValues?.id
            };
            onSave(habitData);
        } catch {
            void 0;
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
        <Modal
            title={initialValues ? "编辑习惯" : "新建习惯"}
            open={visible}
            onCancel={onCancel}
            onOk={handleOk}
            width={600}
        >
            <Form form={form} layout="vertical">
                <Row gutter={16}>
                    <Col span={16}>
                        <Form.Item name="title" label="习惯名称" rules={[{ required: true, message: '请输入名称' }]}>
                            <Input placeholder="例如：早起、阅读、喝水" />
                        </Form.Item>
                    </Col>
                    <Col span={8}>
                         <Form.Item name="color" label="颜色标记">
                            <Select>
                                {PRESET_COLORS.map(({ color, name }) => (
                                    <Option key={color} value={color}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <div style={{ width: 16, height: 16, borderRadius: 4, background: color }} />
                                            {name}
                                        </div>
                                    </Option>
                                ))}
                            </Select>
                        </Form.Item>
                    </Col>
                </Row>

                <Row gutter={16}>
                    <Col span={8}>
                        <Form.Item name="type" label="打卡类型">
                            <Select onChange={(value) => {
                                if (value === 'time') {
                                    form.setFieldValue('unit', '分钟');
                                } else if (value === 'count') {
                                    form.setFieldValue('unit', '次');
                                } else {
                                    form.setFieldValue('unit', '');
                                }
                            }}>
                                <Option value="boolean">打钩 (是/否)</Option>
                                <Option value="count">计数 (次/个)</Option>
                                <Option value="time">计时 (分钟)</Option>
                            </Select>
                        </Form.Item>
                    </Col>
                    <Col span={8}>
                        <Form.Item shouldUpdate={(prev, curr) => prev.type !== curr.type}>
                            {() => (
                                <Form.Item name="goal" label="目标数值">
                                    <InputNumber min={1} style={{ width: '100%' }} disabled={form.getFieldValue('type') === 'boolean'} />
                                </Form.Item>
                            )}
                        </Form.Item>
                    </Col>
                    <Col span={8}>
                         <Form.Item shouldUpdate={(prev, curr) => prev.type !== curr.type}>
                            {() => (
                                <Form.Item name="unit" label="单位">
                                    <Input disabled={form.getFieldValue('type') === 'boolean'} />
                                </Form.Item>
                            )}
                        </Form.Item>
                    </Col>
                </Row>

                <Form.Item label="频率设置" style={{ marginBottom: 0 }}>
                    <Row gutter={16}>
                        <Col span={8}>
                            <Form.Item name="frequencyType">
                                <Select>
                                    <Option value="daily">每天</Option>
                                    <Option value="weekly">每周</Option>
                                    <Option value="monthly">每月</Option>
                                    <Option value="custom">自定义间隔</Option>
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col span={16}>
                            <Form.Item
                                noStyle
                                shouldUpdate={(prev, curr) => prev.frequencyType !== curr.frequencyType}
                            >
                                {({ getFieldValue }) => {
                                    const type = getFieldValue('frequencyType');
                                    if (type === 'weekly') {
                                        return (
                                            <Form.Item name="frequencyDays">
                                                <Select mode="multiple" placeholder="选择周几">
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
                                            <Form.Item name="frequencyDays">
                                                <Select mode="multiple" placeholder="选择日期">
                                                    {Array.from({ length: 31 }, (_, i) => (
                                                        <Option key={i + 1} value={i + 1}>{i + 1}日</Option>
                                                    ))}
                                                </Select>
                                            </Form.Item>
                                        );
                                    }
                                    if (type === 'custom') {
                                        return (
                                            <Form.Item name="frequencyInterval" label="每隔几天">
                                                <InputNumber min={1} addonAfter="天" />
                                            </Form.Item>
                                        );
                                    }
                                    return null;
                                }}
                            </Form.Item>
                        </Col>
                    </Row>
                </Form.Item>

                <Form.Item name="timeOfDay" label="建议时段">
                    <Radio.Group>
                        <Radio.Button value="any">任意</Radio.Button>
                        <Radio.Button value="morning">上午</Radio.Button>
                        <Radio.Button value="afternoon">下午</Radio.Button>
                        <Radio.Button value="evening">晚上</Radio.Button>
                    </Radio.Group>
                </Form.Item>
            </Form>
        </Modal>
    );
};

export default HabitForm;
