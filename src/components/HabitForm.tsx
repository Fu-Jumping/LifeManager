import React, { useEffect, useRef, useState } from 'react';
import { App, DatePicker, Form, InputNumber, Select } from 'antd';
import type dayjs from 'dayjs';
import type { Habit } from '../types';
import { formatLogicalDate, parseStrictDateInput } from '../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE } from '../utils/progressTime';
import PcColorSwatchField from './PcDialogControls';

import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from './paper';
import { DSButton, DSInput, DSSegmented } from './design-system';

interface HabitFormProps {
    visible: boolean;
    onCancel: () => void;
    onSave: (habit: Omit<Habit, 'id' | 'createdAt' | 'archived'> & { id?: string }) => void | Promise<void>;
    initialValues?: Habit | null;
    logicalTodayStr?: string;
    dayStartHour?: number;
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
    disabled?: boolean;
}> = ({ value = 'any', onChange, disabled = false }) => (
    <DSSegmented
        options={TIME_OF_DAY_OPTIONS}
        value={value}
        onChange={(next) => onChange?.(next)}
        disabled={disabled}
        fixedWidth
        aria-label="建议时段"
        className="habit-form__time-of-day"
        data-testid="habit-form-time-of-day-switch"
    />
);

const PRESET_COLORS = [
    { color: '#10b981', name: '翠竹绿' },
    { color: '#1677ff', name: '晴空蓝' },
    { color: '#52c41a', name: '青草绿' },
    { color: '#faad14', name: '琥珀黄' },
    { color: '#f5222d', name: '火焰红' },
    { color: '#722ed1', name: '罗兰紫' },
    { color: '#eb2f96', name: '蔷薇粉' },
    { color: '#13c2c2', name: '碧海青' },
    { color: '#fa8c16', name: '落日橙' },
];

const parseStrictFrequencyDay = (
    day: unknown,
    options: { allowSevenAsZero?: boolean; min: number; max: number },
): number | null => {
    if (typeof day !== 'number' && typeof day !== 'string') return null;
    if (typeof day === 'string' && day.trim() === '') return null;
    const parsed = Number(day);
    if (!Number.isInteger(parsed)) return null;
    const normalized = options.allowSevenAsZero && parsed === 7 ? 0 : parsed;
    if (normalized < options.min || normalized > options.max) return null;
    return normalized;
};

const normalizeHabitFrequencyDays = (
    frequencyType: Habit['frequency']['type'] | undefined,
    days: unknown,
): number[] | undefined => {
    if (!Array.isArray(days)) return undefined;
    if (frequencyType === 'weekly') {
        const normalized = Array.from(
            new Set(
                days
                    .map((day) => parseStrictFrequencyDay(day, { allowSevenAsZero: true, min: 0, max: 6 }))
                    .filter((day): day is number => day !== null),
            ),
        ).sort((a, b) => a - b);
        return normalized.length > 0 ? normalized : undefined;
    }
    if (frequencyType === 'monthly') {
        const normalized = Array.from(
            new Set(
                days
                    .map((day) => parseStrictFrequencyDay(day, { min: 1, max: 31 }))
                    .filter((day): day is number => day !== null),
            ),
        ).sort((a, b) => a - b);
        return normalized.length > 0 ? normalized : undefined;
    }
    return undefined;
};

const serializeHabitFormValues = (values: Record<string, unknown>) => {
    const type = values.type ?? 'boolean';
    const frequencyType = (values.frequencyType ?? 'daily') as Habit['frequency']['type'];
    const isNumeric = type === 'count' || type === 'time';
    return JSON.stringify({
        title: typeof values.title === 'string' ? values.title : '',
        type,
        goal: isNumeric ? (values.goal ?? 1) : 1,
        unit: isNumeric ? (typeof values.unit === 'string' ? values.unit : '') : '',
        frequencyType,
        frequencyDays:
            frequencyType === 'weekly' || frequencyType === 'monthly'
                ? (normalizeHabitFrequencyDays(frequencyType, values.frequencyDays) ?? [])
                : [],
        frequencyInterval: frequencyType === 'custom' ? (values.frequencyInterval ?? null) : null,
        startDate:
            frequencyType === 'custom'
                ? (values.startDate && typeof (values.startDate as dayjs.Dayjs).format === 'function'
                    ? (values.startDate as dayjs.Dayjs).format('YYYY-MM-DD')
                    : (typeof values.startDate === 'string' ? values.startDate : ''))
                : '',
        timeOfDay: values.timeOfDay ?? 'any',
        color: values.color ?? '#10b981',
    });
};

const HabitForm: React.FC<HabitFormProps> = ({ visible, onCancel, onSave, initialValues, logicalTodayStr, dayStartHour = 0 }) => {
    const { modal } = App.useApp();
    const [form] = Form.useForm();
    const [submitting, setSubmitting] = useState(false);
    const submittingRef = useRef(false);
    const [snapshotHabit, setSnapshotHabit] = useState<Habit | null>(initialValues ?? null);
    const initialSnapshotRef = useRef<string>('');
    const initializedKeyRef = useRef<string | null>(null);
    const discardConfirmOpenRef = useRef(false);
    const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
    const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
    const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
    const resolvedLogicalToday = logicalTodayStr || formatLogicalDate(undefined, dayStartHour);
    const resolvedLogicalTodayRef = useRef(resolvedLogicalToday);
    const displayHabit = visible ? (initialValues ?? null) : snapshotHabit;
    const isEditing = Boolean(displayHabit);

    useEffect(() => {
        resolvedLogicalTodayRef.current = resolvedLogicalToday;
    }, [resolvedLogicalToday]);

    useEffect(() => {
        if (!visible) {
            initializedKeyRef.current = null;
            return;
        }
        const initKey = initialValues?.id ?? '__new__';
        if (initializedKeyRef.current === initKey) {
            return;
        }
        initializedKeyRef.current = initKey;
        submittingRef.current = false;
        setSubmitting(false);
        discardConfirmOpenRef.current = false;
        setSnapshotHabit(initialValues ?? null);
        form.resetFields();
        const frequencyType = initialValues?.frequency?.type ?? 'daily';
        const parsedStartDate = initialValues?.startDate
            ? parseStrictDateInput(initialValues.startDate)
            : (frequencyType === 'custom'
                ? parseStrictDateInput(resolvedLogicalTodayRef.current)
                : null);
        const nextValues = initialValues
            ? {
                ...initialValues,
                timeOfDay: initialValues.timeOfDay ?? 'any',
                color: initialValues.color ?? '#10b981',
                frequencyType,
                frequencyDays: normalizeHabitFrequencyDays(frequencyType, initialValues.frequency?.days),
                frequencyInterval: initialValues.frequency?.interval,
                startDate: parsedStartDate ?? undefined,
            }
            : {
                title: '',
                type: 'boolean',
                goal: 1,
                unit: '次',
                frequencyType: 'daily',
                frequencyDays: undefined,
                frequencyInterval: undefined,
                startDate: undefined,
                timeOfDay: 'any',
                color: '#10b981',
            };
        form.setFieldsValue(nextValues);
        initialSnapshotRef.current = serializeHabitFormValues(nextValues);
    }, [visible, initialValues, form]);

    const handleOk = async () => {
        if (!visible || submittingRef.current) return;
        submittingRef.current = true;
        setSubmitting(true);
        let values: {
            title: string;
            type: Habit['type'];
            goal?: number;
            unit?: string;
            frequencyType: Habit['frequency']['type'];
            frequencyDays?: number[];
            frequencyInterval?: number;
            startDate?: dayjs.Dayjs;
            timeOfDay?: Habit['timeOfDay'];
            color?: string | { toHexString?: () => string };
        };
        try {
            values = await form.validateFields();
        } catch {
            submittingRef.current = false;
            setSubmitting(false);
            return;
        }

        try {
            const frequencyType = values.frequencyType as Habit['frequency']['type'];
            const targetHabit = initialValues ?? snapshotHabit;
            const resolvedStartDate = frequencyType === 'custom'
                ? (values.startDate?.format('YYYY-MM-DD') || targetHabit?.startDate || resolvedLogicalToday)
                : targetHabit?.startDate;
            const habitData = {
                title: typeof values.title === 'string' ? values.title.trim() : '',
                type: values.type,
                goal: values.type === 'boolean' ? 1 : (values.goal ?? 1),
                unit: typeof values.unit === 'string' ? values.unit.trim() : (values.unit ?? ''),
                frequency: {
                    type: frequencyType,
                    days: frequencyType === 'weekly' || frequencyType === 'monthly'
                        ? normalizeHabitFrequencyDays(frequencyType, values.frequencyDays)
                        : undefined,
                    interval: frequencyType === 'custom' ? values.frequencyInterval : undefined,
                },
                ...(resolvedStartDate ? { startDate: resolvedStartDate } : {}),
                timeOfDay: values.timeOfDay,
                color: typeof values.color === 'string' ? values.color : values.color?.toHexString?.() ?? '#10b981',
                icon: targetHabit?.icon,
                id: targetHabit?.id
            };
            await onSave(habitData);
        } catch {
            // 保留弹窗与已填表单内容，由外层提示保存失败
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    const handleBeforeClose = () => {
        if (submittingRef.current) return false;
        const currentSerialized = serializeHabitFormValues(form.getFieldsValue(true) as Record<string, unknown>);
        if (currentSerialized === initialSnapshotRef.current) {
            return true;
        }
        if (discardConfirmOpenRef.current) {
            return false;
        }
        discardConfirmOpenRef.current = true;
        discardConfirmRef.current = modal.confirm({
            title: '放弃未保存的修改？',
            content: '当前习惯表单有未保存的更改，关闭后将丢失。',
            okText: '放弃并关闭',
            cancelText: '继续编辑',
            okButtonProps: { danger: true },
            rootClassName: paperModalCompatClassNames.confirm,
            onOk: () => {
                discardConfirmOpenRef.current = false;
                discardConfirmRef.current?.destroy();
                discardConfirmRef.current = null;
                onCancel();
            },
            onCancel: () => {
                discardConfirmOpenRef.current = false;
                discardConfirmRef.current = null;
            },
            afterClose: () => {
                discardConfirmOpenRef.current = false;
                discardConfirmRef.current = null;
            },
        });
        return false;
    };

    const handleCancelClick = () => {
        if (handleBeforeClose()) {
            onCancel();
        }
    };

    useEffect(() => {
        if (!visible) {
            discardConfirmOpenRef.current = false;
            discardConfirmRef.current?.destroy();
            discardConfirmRef.current = null;
        }
    }, [visible]);

    useEffect(() => () => {
        discardConfirmOpenRef.current = false;
        discardConfirmRef.current?.destroy();
        discardConfirmRef.current = null;
    }, []);

    return (
        <PaperModal
            className="habit-form-paper-modal"
            title={isEditing ? "编辑习惯" : "新建习惯"}
            open={visible}
            onBeforeClose={handleBeforeClose}
            onClose={onCancel}
            closeDisabled={submitting}
            width={600}
            kind="form"
            fixedFooter
            closeLabel={isEditing ? "关闭编辑习惯" : "关闭新建习惯"}
            footer={
                <div className="paper-compact-actions">
                    <DSButton intent="solid" mode="secondary" disabled={submitting} onClick={handleCancelClick}>取消</DSButton>
                    <DSButton intent="themed" mode="primary" loading={submitting} disabled={submitting} onClick={() => void handleOk()}>保存</DSButton>
                </div>
            }
        >
            <Form form={form} layout="vertical" disabled={submitting} className="paper-form-stack">
                <div className="pc-dlg-grid">
                    <div>
                        <Form.Item
                            name="title"
                            label="习惯名称"
                            rules={[
                                { required: true, whitespace: true, message: '请输入名称' },
                                { max: 40, message: '习惯名称最多 40 个字' },
                            ]}
                        >
                            <DSInput maxLength={40} disabled={submitting} placeholder="例如：早起、阅读、喝水" onPressEnter={() => void handleOk()} />
                        </Form.Item>
                    </div>
                    <div>
                         <Form.Item name="color" label="颜色标记">
                            <PcColorSwatchField options={PRESET_COLORS} ariaLabel="习惯颜色标记" disabled={submitting} />
                        </Form.Item>
                    </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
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
                                                    if (Math.round(val * 1_000_000) / 1_000_000 < 0.01) {
                                                        throw new Error('目标数值不能小于 0.01');
                                                    }
                                                    if (val > MAX_SAFE_PROGRESS_VALUE) {
                                                        throw new Error(`目标数值不能超过 ${MAX_SAFE_PROGRESS_VALUE}`);
                                                    }
                                                },
                                            },
                                        ] : undefined}
                                    >
                                        <InputNumber min={0} max={MAX_SAFE_PROGRESS_VALUE} style={{ width: '100%' }} disabled={!isNumericGoal} />
                                    </Form.Item>
                                );
                            }}
                        </Form.Item>
                    </div>
                    <div>
                         <Form.Item noStyle shouldUpdate={(prev, curr) => prev.type !== curr.type}>
                            {({ getFieldValue }) => {
                                const habitType = getFieldValue('type');
                                const isNumericType = habitType === 'count' || habitType === 'time';
                                return (
                                    <Form.Item
                                        name="unit"
                                        label="单位"
                                        validateFirst
                                        rules={
                                            isNumericType
                                                ? [
                                                    { required: true, whitespace: true, message: '请输入单位' },
                                                    { max: 16, message: '单位最多 16 个字' },
                                                ]
                                                : [{ max: 16, message: '单位最多 16 个字' }]
                                        }
                                    >
                                        <DSInput maxLength={16} disabled={submitting || habitType === 'boolean'} onPressEnter={() => void handleOk()} />
                                    </Form.Item>
                                );
                            }}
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
                                    onChange={(nextType) => {
                                        const currentStartDate = form.getFieldValue('startDate');
                                        const defaultCustomStart =
                                            nextType === 'custom'
                                                ? (currentStartDate ?? (parseStrictDateInput(resolvedLogicalToday) ?? undefined))
                                                : undefined;
                                        form.setFields([
                                            { name: 'frequencyDays', value: undefined, errors: [] },
                                            { name: 'frequencyInterval', value: undefined, errors: [] },
                                            ...(nextType === 'custom' && !currentStartDate
                                                ? [{ name: 'startDate', value: defaultCustomStart, errors: [] }]
                                                : []),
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
                                shouldUpdate={(prev, curr) =>
                                    prev.frequencyType !== curr.frequencyType || prev.frequencyDays !== curr.frequencyDays
                                }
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
                                        const selectedDays = getFieldValue('frequencyDays');
                                        const hasMonthEndRisk = Array.isArray(selectedDays)
                                            && selectedDays.some((day) => typeof day === 'number' && day >= 29);
                                        return (
                                            <Form.Item
                                                key="monthly-days"
                                                name="frequencyDays"
                                                rules={[{ required: true, type: 'array', min: 1, message: '请至少选择一个日期' }]}
                                                extra={hasMonthEndRisk ? '含 29–31 日时，遇小月或平年自动贴到当月最后一天触发。' : undefined}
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
                                            <div key="custom-fields" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                                <Form.Item
                                                    key="custom-interval"
                                                    name="frequencyInterval"
                                                    label="每隔几天"
                                                    validateFirst
                                                    rules={[
                                                        { required: true, message: '请输入间隔天数' },
                                                        {
                                                            validator: async (_, val) => {
                                                                if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val)) {
                                                                    throw new Error('间隔天数必须为整数');
                                                                }
                                                                if (val < 1) {
                                                                    throw new Error('间隔天数必须大于等于 1');
                                                                }
                                                                if (val > 3650) {
                                                                    throw new Error('间隔天数不能超过 3650 天');
                                                                }
                                                            },
                                                        },
                                                    ]}
                                                >
                                                    <InputNumber precision={0} changeOnBlur={false} suffix="天" style={{ width: '100%' }} />
                                                </Form.Item>
                                                <Form.Item
                                                    key="custom-start-date"
                                                    name="startDate"
                                                    label="起始日期"
                                                    rules={[{ required: true, message: '请选择起始日期' }]}
                                                >
                                                    <DatePicker
                                                        allowClear={false}
                                                        style={{ width: '100%' }}
                                                        classNames={datePickerClassNames}
                                                    />
                                                </Form.Item>
                                            </div>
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
                    <TimeOfDaySegmented disabled={submitting} />
                </Form.Item>
            </Form>
        </PaperModal>
    );
};

export default HabitForm;
