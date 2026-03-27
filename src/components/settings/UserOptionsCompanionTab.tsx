import React from 'react';
import { Alert, Form, Input, Select, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';
import type { AppSettings } from '../../types';
import { getGreetingMessage } from '../../utils/timeUtils';

const { Title, Text } = Typography;
const { Option } = Select;

const previewCardStyle: React.CSSProperties = {
  background: 'var(--color-bg-subtle)',
  borderRadius: 14,
  border: '1px solid var(--color-border-light)',
  padding: 16,
  minHeight: 148,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

interface UserOptionsCompanionTabProps {
  form: FormInstance;
  buildSettingsFromValues: (values: Record<string, any>) => AppSettings;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsCompanionTab: React.FC<UserOptionsCompanionTabProps> = ({
  form,
  buildSettingsFromValues,
  sectionTitleStyle,
}) => {
  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>陪伴与欢迎</Title>
      <Alert
        title="系统会根据时间、当天安排和专注状态自动生成欢迎语"
        description="这里不需要自己写早安午安晚安。你只需要告诉我，你更喜欢被怎样称呼，以及整体彩度和温度。"
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
      />

      <Form.Item name="companionUseCustomName" label="使用自定义称呼" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item shouldUpdate={(prev, curr) => prev.companionUseCustomName !== curr.companionUseCustomName} noStyle>
        {({ getFieldValue }) => getFieldValue('companionUseCustomName') ? (
          <Form.Item name="companionCustomName" label="自定义称呼">
            <Input placeholder="比如：阿满、小满同学、小朋友" maxLength={20} />
          </Form.Item>
        ) : null}
      </Form.Item>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <Form.Item name="companionTone" label="陪伴风格" style={{ flex: '1 1 260px' }}>
          <Select>
            <Option value="gentle">温柔陪伴</Option>
            <Option value="calm">安静克制</Option>
            <Option value="light">轻松明亮</Option>
          </Select>
        </Form.Item>
        <Form.Item name="companionNameUsage" label="名字出现方式" style={{ flex: '1 1 260px' }}>
          <Select>
            <Option value="balanced">自然出现（推荐）</Option>
            <Option value="always">每次都带上称呼</Option>
            <Option value="minimal">尽量少直接点名</Option>
          </Select>
        </Form.Item>
      </div>

      <Form.Item name="companionLateNightCare" label="深夜时更温柔地提醒我" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>
      <Form.Item name="companionFocusCare" label="当天已有专注时，优先给我一点肯定和松弛感" valuePropName="checked">
        <Switch checkedChildren="开启" unCheckedChildren="关闭" />
      </Form.Item>

      <Form.Item shouldUpdate noStyle>
        {({ getFieldsValue }) => {
          const draftSettings = buildSettingsFromValues(getFieldsValue(true));
          const previewItems = [
            {
              title: '清晨打开',
              context: { now: new Date('2026-03-20T08:30:00'), plannedCount: 2, focusMinutes: 0 },
            },
            {
              title: '晚上收尾',
              context: { now: new Date('2026-03-20T19:30:00'), plannedCount: 3, focusMinutes: 60 },
            },
            {
              title: '深夜使用',
              context: { now: new Date('2026-03-20T23:20:00'), plannedCount: 5, focusMinutes: 90 },
            },
          ] as const;

          return (
            <div style={{ marginTop: 24 }}>
              <Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>效果预览</Title>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {previewItems.map((item) => {
                  const greeting = getGreetingMessage(
                    draftSettings.general.username,
                    draftSettings,
                    item.context,
                  );

                  return (
                    <div key={item.title} style={previewCardStyle}>
                      <Text type="secondary" style={{ fontSize: 12 }}>{item.title}</Text>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 26 }}>{greeting.icon}</span>
                        <Text strong style={{ color: 'var(--color-text-main)' }}>{greeting.greeting}</Text>
                      </div>
                      <Text type="secondary" style={{ lineHeight: 1.7 }}>{greeting.supportingText}</Text>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }}
      </Form.Item>
    </Form>
  );
};

export default UserOptionsCompanionTab;
