import React from 'react';
import { Form, Radio, Slider, Switch, Typography } from 'antd';
import type { FormInstance } from 'antd';

const { Title } = Typography;

interface UserOptionsFocusTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsFocusTab: React.FC<UserOptionsFocusTabProps> = ({
  form,
  sectionTitleStyle,
}) => {
  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>专注设置</Title>
      <div className="user-options-greenhouse__card-stack">
        <section className="user-options-greenhouse__section-card">
          <Title level={5} style={{ marginTop: 0 }}>专注记录</Title>
          <Form.Item name="defaultFocusDuration" label="默认专注时长（分钟）">
            <Radio.Group buttonStyle="solid">
              <Radio.Button value={25}>25</Radio.Button>
              <Radio.Button value={45}>45</Radio.Button>
              <Radio.Button value={60}>60</Radio.Button>
              <Radio.Button value={90}>90</Radio.Button>
            </Radio.Group>
          </Form.Item>

          <Form.Item name="allowManualFocusEntry" label="允许手动补录专注记录" valuePropName="checked">
            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
        </section>

        <section className="user-options-greenhouse__section-card">
          <Title level={5} style={{ marginTop: 0 }}>声音反馈</Title>
          <Form.Item name="soundVolume" label="提示音音量">
            <Slider min={0} max={100} />
          </Form.Item>
          <Form.Item name="focusSfxEnabled" label="专注计时提示音" valuePropName="checked">
            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
        </section>
      </div>
    </Form>
  );
};

export default UserOptionsFocusTab;
