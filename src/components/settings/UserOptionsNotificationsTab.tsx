import React from 'react';
import { Alert, Divider, Form, InputNumber, Switch, TimePicker, Typography } from 'antd';
import type { FormInstance } from 'antd';

const { Title } = Typography;

interface UserOptionsNotificationsTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsNotificationsTab: React.FC<UserOptionsNotificationsTabProps> = ({
  form,
  sectionTitleStyle,
}) => {
  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>提醒与通知</Title>
      <Alert
        description="这些提醒仍然以轻量为主，避免打断感太强。"
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
      />

      <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>每日总结提醒</Title>
      <Form.Item name="notifyDailySummary" label="开启每日总结提醒" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item shouldUpdate={(prev, curr) => prev.notifyDailySummary !== curr.notifyDailySummary} noStyle>
        {({ getFieldValue }) => getFieldValue('notifyDailySummary') ? (
          <Form.Item name="notifyDailySummaryTime" label="提醒时间">
            <TimePicker format="HH:mm" style={{ width: '100%' }} />
          </Form.Item>
        ) : null}
      </Form.Item>

      <Divider style={{ margin: '12px 0 16px' }} />
      <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>长时间专注提醒</Title>
      <Form.Item name="notifyFocusReminder" label="专注太久时提醒我休息" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item shouldUpdate={(prev, curr) => prev.notifyFocusReminder !== curr.notifyFocusReminder} noStyle>
        {({ getFieldValue }) => getFieldValue('notifyFocusReminder') ? (
          <Form.Item name="notifyFocusReminderInterval" label="提醒间隔（分钟）">
            <InputNumber min={60} step={30} style={{ width: '100%' }} />
          </Form.Item>
        ) : null}
      </Form.Item>
    </Form>
  );
};

export default UserOptionsNotificationsTab;
