import React from 'react';
import { Alert, Form, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';

const { Title, Paragraph } = Typography;

interface UserOptionsDailySummaryTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsDailySummaryTab: React.FC<UserOptionsDailySummaryTabProps> = ({
  form,
  sectionTitleStyle,
}) => {
  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>每日总结</Title>
      <Alert
        description="关闭的板块会从每日总结页面和每日总结导出图中一起隐藏，但数据仍会保留。"
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
      />
      <Paragraph type="secondary" style={{ marginTop: 0 }}>
        任务板块在页面里对应“待办清单”，在导出图里对应“完成任务”。
      </Paragraph>

      <Form.Item name="showDailySummarySleep" label="显示昨日睡眠" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryFocus" label="显示今日专注" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryDiet" label="显示今日饮食" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryJournal" label="显示今日记录" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryTasks" label="显示任务板块" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryProjectProgress" label="显示项目进度" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryHabits" label="显示习惯打卡" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="showDailySummaryTomorrowTasks" label="显示明天任务" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
    </Form>
  );
};

export default UserOptionsDailySummaryTab;
