import { formatToolDisplayName } from '../../shared/ai/userFacingCopy';
import type { AIChatMessage } from '../../types/ai';

export interface SessionContextReadSummary {
  id: string;
  toolName: string;
  label: string;
  detail: string;
  timestamp: string;
}

/**
 * 显式只读本机工具白名单（与主进程 `electron/ai/tools/riskPolicy.ts` 的 `READ_ONLY_EXACT_TOOLS` 对齐，
 * 排除 `web.search` / `skills.*` / `tools.load_extra` 等非本机记录读取工具，避免整命名空间通配误归类未来写工具）。
 */
const LOCAL_READ_ONLY_EXACT_TOOLS = new Set<string>([
  'chat.search_history',
  'context.get_daily_snapshot',
  'dietFavorites.list',
  'focus.get_live_snapshot',
  'journal.read_range',
  'memory.audit_list',
  'memory.list_commitments',
  'memory.search',
  'notes.list_tree',
  'notes.meta_get',
  'notes.read',
  'notes.search',
  'patterns.correlate',
  'planning.get_energy_budget',
  'profile.get',
  'records.query',
  'records.search_fulltext',
  'reflectionLetters.list',
  'settings.get_public',
  'taskOccurrences.list',
]);

const isLocalReadTool = (toolName: string): boolean => {
  const normalized = toolName.trim();
  if (!normalized || normalized === 'web.search') {
    return false;
  }
  return LOCAL_READ_ONLY_EXACT_TOOLS.has(normalized);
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
