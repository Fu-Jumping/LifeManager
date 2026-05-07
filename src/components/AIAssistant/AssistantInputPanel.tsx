import React from 'react';
import { Button, Card, Input, Space, Typography } from 'antd';

const { Paragraph, Text } = Typography;
const { TextArea } = Input;

interface AssistantInputPanelProps {
  value: string;
  title?: string;
  intro?: string;
  placeholder?: string;
  submitLabel?: string;
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  loading?: boolean;
  helperText?: string | null;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

const AssistantInputPanel: React.FC<AssistantInputPanelProps> = ({
  value,
  title = '输入区',
  intro = '直接输入要整理的内容，AI 会生成候选。',
  placeholder = '例如：今天把统计页导出问题处理掉，顺便写进今日总结，再给明天加一个找导师的任务。',
  submitLabel = '开始解析',
  inputDisabled,
  submitDisabled,
  loading,
  helperText,
  onChange,
  onSubmit,
}) => (
  <Card
    title={title}
    variant="borderless"
    style={{ height: '100%' }}
    styles={{
      body: {
        height: '100%',
      },
    }}
  >
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
      <Paragraph type="secondary" style={{ marginBottom: 0 }}>
        {intro}
      </Paragraph>
      <TextArea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={inputDisabled}
        rows={6}
        placeholder={placeholder}
      />
      {helperText ? (
        <Text type="secondary">
          {helperText}
        </Text>
      ) : null}
      <div style={{ marginTop: 'auto' }}>
        <Button
          type="primary"
          loading={loading}
          disabled={submitDisabled || !value.trim()}
          onClick={onSubmit}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  </Card>
);

export default AssistantInputPanel;
