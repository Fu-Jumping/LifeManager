import type { ReflectionLetter } from '../../types';
import type { AIChatMessage, AIMessageMetricItem } from '../../types/ai';

const ACTION_STATUS_LABELS: Record<string, string> = {
  suggested: '待确认',
  confirmed: '已采纳',
  rejected: '已忽略',
  rewritten: '已改写',
};

/**
 * 解析消息对应的 3 项真实结构化指标；绝不编造占位数字。
 */
export const resolveMessageMetrics = (
  message: AIChatMessage,
  reflectionLetters?: readonly ReflectionLetter[],
): AIMessageMetricItem[] | null => {
  if (message.role !== 'assistant') {
    return null;
  }

  if (Array.isArray(message.metrics) && message.metrics.length >= 3) {
    const valid = message.metrics
      .filter((item) => (
        Boolean(item)
        && typeof item.label === 'string'
        && typeof item.value === 'string'
        && item.label.trim().length > 0
        && item.value.trim().length > 0
      ))
      .slice(0, 3);
    if (valid.length === 3) {
      return valid;
    }
  }

  const letterBlock = message.blocks.find((block) => block.kind === 'reflection-letter');
  if (letterBlock && letterBlock.kind === 'reflection-letter' && Array.isArray(reflectionLetters)) {
    const letter = reflectionLetters.find((item) => item.id === letterBlock.letterId);
    if (letter) {
      const obsCount = Array.isArray(letter.observations) ? letter.observations.length : 0;
      const sufficientCount = Array.isArray(letter.observations)
        ? letter.observations.filter((obs: ReflectionLetter['observations'][number]) => obs.dataStatus === 'sufficient').length
        : 0;
      const sourceCount = Array.isArray(letter.derivedFrom) ? letter.derivedFrom.length : 0;
      const actionStatus = ACTION_STATUS_LABELS[letter.suggestedAction?.status ?? ''] ?? '待确认';
      return [
        {
          label: '观察维度',
          value: `${obsCount} 项`,
          ...(sufficientCount > 0 ? { hint: `${sufficientCount} 项数据充足` } : {}),
        },
        {
          label: '参考来源',
          value: `${sourceCount} 类`,
          hint: `${letter.weekStart} ~ ${letter.weekEnd}`,
        },
        {
          label: '本周建议',
          value: actionStatus,
          ...(letter.suggestedAction?.title ? { hint: letter.suggestedAction.title } : {}),
        },
      ];
    }
  }

  return null;
};

/**
 * 统一用 Math.floor 格式化耗时秒数（STR-01/STR-02），避免流式与落定间出现跳秒。
 */
export const formatElapsedDurationLabel = (durationMs?: number): string | null => {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  const sec = Math.floor(durationMs / 1000);
  if (sec < 1) {
    return '< 1 秒';
  }
  return `${sec} 秒`;
};

/**
 * 格式化无步骤普通回复的耗时与可选首字等待摘要（STR-01）。
 */
export const formatReplyLatencySummary = ({
  durationMs,
  firstTokenMs,
}: {
  durationMs?: number;
  firstTokenMs?: number;
}): string | null => {
  const parts: string[] = [];
  if (typeof firstTokenMs === 'number' && Number.isFinite(firstTokenMs) && firstTokenMs >= 0) {
    const firstSec = Math.floor(firstTokenMs / 1000);
    parts.push(firstSec < 1 ? '首字 < 1 秒' : `首字 ${firstSec} 秒`);
  }
  const total = formatElapsedDurationLabel(durationMs);
  if (total) {
    parts.push(`耗时 ${total}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};
