import { Space, Tag, Typography } from 'antd';
import type { AIToolCapabilityBadge } from '../../services/aiToolCapabilityState';

export interface ModelCapabilityBarProps {
  badges: AIToolCapabilityBadge[];
}

const SOURCE_LABELS: Record<AIToolCapabilityBadge['source'], string> = {
  validated: '已验证',
  preset: '预设',
  custom: '自定义',
};

export const ModelCapabilityBar = ({ badges }: ModelCapabilityBarProps) => (
  <Space wrap className="ai-model-capability-bar">
    {badges.map((badge) => (
      <Tag
        key={badge.key}
        data-enabled={badge.enabled}
        color={badge.enabled ? 'processing' : 'default'}
      >
        <Typography.Text>{badge.label}</Typography.Text>
        <Typography.Text type={badge.enabled ? undefined : 'secondary'}>
          {SOURCE_LABELS[badge.source]}
        </Typography.Text>
      </Tag>
    ))}
  </Space>
);
