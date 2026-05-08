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
  canRestoreLastDraft?: boolean;
  lastDraftSavedAt?: string | null;
  clearDisabled?: boolean;
  restoreDisabled?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClear?: () => void;
  onRestoreLastDraft?: () => void;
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
  canRestoreLastDraft = false,
  lastDraftSavedAt,
  clearDisabled,
  restoreDisabled,
  onChange,
  onSubmit,
  onClear,
  onRestoreLastDraft,
}) => (
  <Card title={title} variant="borderless">
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
      {canRestoreLastDraft && lastDraftSavedAt ? (
        <Text type="secondary">
          上次草稿保存于 {lastDraftSavedAt}
        </Text>
      ) : null}
      <Space wrap>
        <Button
          type="primary"
          loading={loading}
          aria-label={submitLabel}
          disabled={submitDisabled || !value.trim()}
          onClick={onSubmit}
        >
          {submitLabel}
        </Button>
        <Button
          aria-label="恢复上次草稿"
          disabled={!canRestoreLastDraft || restoreDisabled}
          onClick={onRestoreLastDraft}
        >
          恢复上次草稿
        </Button>
        <Button
          aria-label="删除"
          disabled={clearDisabled}
          onClick={onClear}
        >
          删除
        </Button>
      </Space>
    </div>
  </Card>
);

export default AssistantInputPanel;
