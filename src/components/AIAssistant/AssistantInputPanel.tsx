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
  examplesLabel?: string;
  examples?: string[];
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  loading?: boolean;
  helperText?: string | null;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onUseExample?: (example: string) => void;
}

const defaultExamples = [
  '今天把统计页导出问题处理掉，晚上写周回顾，顺便提醒我明天找导师。',
  '我昨晚一点睡，今天中午吃了面和鸡蛋，下午喝了两次水。',
  '这周专注状态一般，课程没怎么落下，但任务推进有点拖。',
];

const AssistantInputPanel: React.FC<AssistantInputPanelProps> = ({
  value,
  title = '输入区',
  intro = '用一段自然语言把今天要整理的内容说出来，AI 会先拆成候选，再由你确认。',
  placeholder = '例如：今天把统计页导出问题处理掉，顺便写进今日总结，再给明天加一个找导师的任务。',
  submitLabel = '开始解析',
  examplesLabel = '示例',
  examples = defaultExamples,
  inputDisabled,
  submitDisabled,
  loading,
  helperText,
  onChange,
  onSubmit,
  onUseExample,
}) => (
  <Card title={title} variant="borderless">
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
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
      <div>
        <Button
          type="primary"
          loading={loading}
          disabled={submitDisabled || !value.trim()}
          onClick={onSubmit}
        >
          {submitLabel}
        </Button>
      </div>
      <div>
        <Text strong>{examplesLabel}：</Text>
        <Space orientation="vertical" size={4} style={{ marginTop: 8 }}>
          {examples.map((example) => (
            onUseExample ? (
              <Button
                key={example}
                type="text"
                onClick={() => onUseExample(example)}
                disabled={inputDisabled}
                style={{
                  padding: 0,
                  height: 'auto',
                  whiteSpace: 'normal',
                  textAlign: 'left',
                  justifyContent: 'flex-start',
                }}
              >
                {example}
              </Button>
            ) : (
              <Text key={example} type="secondary">
                {example}
              </Text>
            )
          ))}
        </Space>
      </div>
    </Space>
  </Card>
);

export default AssistantInputPanel;
