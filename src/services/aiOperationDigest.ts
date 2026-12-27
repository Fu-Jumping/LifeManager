import { formatToolDisplayName, redactSensitiveText } from '../shared/ai/userFacingCopy';
import { formatLocalDateFromIso } from '../utils/logicalDate';
import type {
  AIReflectionOperationDigest,
  AIReflectionOperationDigestItem,
  DBData,
} from '../types';

export interface AIOperationDigestWindow {
  weekStart: string;
  weekEnd: string;
  dayStartHour?: number;
}

const executionDate = (executedAt: string, dayStartHour?: number): string =>
  formatLocalDateFromIso(executedAt, dayStartHour);

const isWithinWeek = (
  executedAt: string,
  weekStart: string,
  weekEnd: string,
  dayStartHour?: number,
): boolean => {
  const date = executionDate(executedAt, dayStartHour);
  return Boolean(date) && date >= weekStart && date <= weekEnd;
};

const resolveCommandLabel = (commandName: string): string =>
  formatToolDisplayName(commandName);

export const buildAIOperationDigest = (
  snapshot: Pick<DBData, 'aiActionExecutions'>,
  window: AIOperationDigestWindow,
): AIReflectionOperationDigest => {
  const { weekStart, weekEnd, dayStartHour } = window;

  const weekExecutions = (snapshot.aiActionExecutions ?? [])
    .filter((execution) => (
      !execution.clearedAt
      && isWithinWeek(execution.executedAt, weekStart, weekEnd, dayStartHour)
    ))
    .sort((left, right) => left.executedAt.localeCompare(right.executedAt));

  const items: AIReflectionOperationDigestItem[] = weekExecutions.map((execution) => ({
    commandLabel: resolveCommandLabel(execution.commandName),
    resultSummary: redactSensitiveText(execution.resultSummary),
    executedAt: execution.executedAt,
    executor: execution.executor,
    undone: Boolean(execution.undoneAt),
  }));

  const undoneCount = items.filter((item) => item.undone).length;
  const autoCount = items.filter((item) => item.executor === 'auto').length;
  const confirmedCount = items.length - autoCount;

  const summary = items.length === 0
    ? '本周 AI 没有执行过任何操作'
    : [
      `本周 AI 共执行 ${items.length} 项操作`,
      `（自动 ${autoCount} 项 / 需确认 ${confirmedCount} 项）`,
      ...(undoneCount > 0 ? [`，其中 ${undoneCount} 项已撤销`] : []),
    ].join('');

  return {
    weekStart,
    weekEnd,
    summary,
    items,
  };
};
