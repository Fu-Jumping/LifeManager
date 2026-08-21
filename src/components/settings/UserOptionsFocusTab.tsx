import React from 'react';
import GreenhouseSegmentedControl from '../GreenhouseSegmentedControl';
import { Form, Slider, Switch, Typography } from 'antd';

const { Title } = Typography;

const FOCUS_DURATION_OPTIONS = [
  { value: '25', label: '25' },
  { value: '45', label: '45' },
  { value: '60', label: '60' },
  { value: '90', label: '90' },
];

const FocusDurationSegmented: React.FC<{
  value?: number;
  onChange?: (value: number) => void;
}> = ({ value, onChange }) => (
  <GreenhouseSegmentedControl
    options={FOCUS_DURATION_OPTIONS}
    value={value != null ? String(value) : '25'}
    onChange={(next) => onChange?.(Number(next))}
    ariaLabel="默认专注时长"
    className="user-options-greenhouse__focus-duration"
    testId="user-options-focus-duration-switch"
  />
);

interface UserOptionsFocusTabProps {
  sectionTitleStyle: React.CSSProperties;
}

const UserOptionsFocusTab: React.FC<UserOptionsFocusTabProps> = ({
  sectionTitleStyle,
}) => {
  return (
    <>
      <Title level={4} style={sectionTitleStyle}>专注设置</Title>
      <div className="user-options-greenhouse__card-stack">
        <section className="user-options-greenhouse__section-card">
          <Title level={5} style={{ marginTop: 0 }}>专注记录</Title>
          <Form.Item name="defaultFocusDuration" label="默认专注时长（分钟）">
            <FocusDurationSegmented />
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
    </>
  );
};

export default UserOptionsFocusTab;
