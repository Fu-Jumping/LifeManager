import { formatToolDisplayName } from '../../shared/ai/userFacingCopy';
import type { AIChatMessage } from '../../types/ai';

export interface SessionContextReadSummary {
  id: string;
  toolName: string;
  label: string;
  detail: string;
  timestamp: string;
}

const READ_TOOL_PREFIXES = [
  'records.',
  'context.',
  'planning.',
  'patterns.',
  'reflectionLetters.',
  'dietFavorites.',
  'taskOccurrences.',
  'focus.get_',
  'settings.get_',
  'chat.search_',
  'memory.search',
  'memory.list_',
  'memory.audit_',
  'profile.get',
  'notes.list',
  'notes.read',
  'notes.search',
  'notes.get_',
];

const isLocalReadTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  if (!normalized || normalized === 'web.search') {
    return false;
  }
  return (
    READ_TOOL_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    || normalized.endsWith('.list')
    || normalized.endsWith('.get')
    || normalized.endsWith('.read')
    || normalized.endsWith('.search')
    || normalized.endsWith('.query')
  );
};

/**
 * 从当前会话已成功执行的工具轨迹中去重汇总本机读取记录（绝不含写操作、联网搜索与未执行项）。
 */
export const extractSessionContextReads = (
  messages: readonly AIChatMessage[],
): SessionContextReadSummary[] => {
  const seen = new Set<string>();
  const items: SessionContextReadSummary[] = [];

  for (const message of messages) {
    if (message.role !== 'assistant' || message.contextExcluded) {
      continue;
    }
    for (const block of message.blocks) {
      if (block.kind !== 'tool-call') {
        continue;
      }
      for (const trace of block.toolCalls) {
        if (trace.status !== 'succeeded' || !isLocalReadTool(trace.toolName)) {
          continue;
        }
        const label = formatToolDisplayName(trace.toolName);
        const detail = (trace.resultSummary || trace.argumentSummary || '').trim();
        const dedupeKey = `${trace.toolName}::${detail}`;
        if (seen.has(dedupeKey)) {
          continue;
        }
        seen.add(dedupeKey);
        items.push({
          id: trace.id || dedupeKey,
          toolName: trace.toolName,
          label,
          detail,
          timestamp: trace.finishedAt || trace.startedAt || message.createdAt,
        });
      }
    }
  }

  return items;
};
