import { memo } from 'react';
import type { AIMessageMetricItem } from '../../types/ai';

export interface ChatMetricsStripProps {
  metrics: readonly AIMessageMetricItem[];
}

export const ChatMetricsStrip = memo(function ChatMetricsStrip({
  metrics,
}: ChatMetricsStripProps) {
  if (metrics.length !== 3) {
    return null;
  }

  return (
    <div
      className="ai-metrics-strip"
      data-testid="ai-metrics-strip"
      role="group"
      aria-label="关键指标"
    >
      {metrics.map((metric, idx) => (
        <div
          key={`${metric.label}-${idx}`}
          className="ai-metrics-strip__cell"
          title={metric.hint}
        >
          <span className="ai-metrics-strip__label">{metric.label}</span>
          <span className="ai-metrics-strip__value">{metric.value}</span>
          {metric.hint ? (
            <span className="ai-metrics-strip__hint">{metric.hint}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
});
