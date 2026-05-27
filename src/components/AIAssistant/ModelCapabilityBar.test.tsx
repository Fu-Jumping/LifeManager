import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { ModelCapabilityBar } from './ModelCapabilityBar';
import type { AIToolCapabilityBadge } from '../../services/aiToolCapabilityState';

const labels = ['结构化', '工具', '联网', '视觉', '文件', '图片', '思考', '流式'];

const badges: AIToolCapabilityBadge[] = labels.map((label, index) => ({
  key: `capability-${index}` as AIToolCapabilityBadge['key'],
  label,
  enabled: index !== 3,
  source: index % 2 === 0 ? 'validated' : 'preset',
}));

describe('ModelCapabilityBar', () => {
  it('renders all Cherry Studio style capability labels', () => {
    render(<ModelCapabilityBar badges={badges} />);

    for (const label of labels) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('marks disabled capabilities distinctly', () => {
    render(<ModelCapabilityBar badges={badges} />);

    expect(screen.getByText('视觉').closest('[data-enabled]')).toHaveAttribute(
      'data-enabled',
      'false',
    );
  });

  it('distinguishes validated and preset sources', () => {
    render(<ModelCapabilityBar badges={badges} />);

    expect(screen.getAllByText('已验证').length).toBeGreaterThan(0);
    expect(screen.getAllByText('预设').length).toBeGreaterThan(0);
  });
});
