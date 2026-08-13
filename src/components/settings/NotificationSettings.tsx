import React from 'react';
import { Form, Switch, TimePicker, InputNumber, Divider, Alert } from 'antd';
import dayjs from 'dayjs';
import { greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';

const NotificationSettings: React.FC = () => {
    const timePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

    return (
        <div style={{ padding: '0 16px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <Alert 
                message="通知说明" 
                description="请确保您的操作系统允许应用发送通知。"
                type="info"
                showIcon
                style={{ marginBottom: 24 }}
            />

            <Divider titlePlacement="left">每日总结提醒</Divider>
            <Form.Item name={['notifications', 'dailySummary', 'enabled']} label="启用每日总结提醒" valuePropName="checked">
                <Switch />
            </Form.Item>
            
            <Form.Item 
                noStyle 
                shouldUpdate={(prev, curr) => prev.notifications?.dailySummary?.enabled !== curr.notifications?.dailySummary?.enabled}
            >
                {({ getFieldValue }) => {
                    const enabled = getFieldValue(['notifications', 'dailySummary', 'enabled']);
                    return enabled ? (
                        <Form.Item 
                            name={['notifications', 'dailySummary', 'time']} 
                            label="提醒时间"
                            getValueProps={(value) => ({ value: value ? dayjs(value, 'HH:mm') : null })}
                            getValueFromEvent={(time) => time ? time.format('HH:mm') : null}
                        >
                            <TimePicker format="HH:mm" classNames={timePickerClassNames} />
                        </Form.Item>
                    ) : null;
                }}
            </Form.Item>

            <Divider titlePlacement="left">专注提醒</Divider>
            <Form.Item name={['notifications', 'focusReminder', 'enabled']} label="启用长时间专注提醒" valuePropName="checked">
                <Switch />
            </Form.Item>
            
            <Form.Item 
                noStyle 
                shouldUpdate={(prev, curr) => prev.notifications?.focusReminder?.enabled !== curr.notifications?.focusReminder?.enabled}
            >
                {({ getFieldValue }) => {
                    const enabled = getFieldValue(['notifications', 'focusReminder', 'enabled']);
                    return enabled ? (
                        <Form.Item name={['notifications', 'focusReminder', 'interval']} label="提醒间隔 (分钟)">
                            <InputNumber min={15} max={240} step={15} />
                        </Form.Item>
                    ) : null;
                }}
            </Form.Item>
        </div>
    );
};

export default NotificationSettings;
