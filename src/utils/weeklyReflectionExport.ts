// src/utils/weeklyReflectionExport.ts
// 共享周复盘导出摘要纯函数：严格对齐 WeeklySummaryExport.tsx 的 aiReflection 字段定义。

import type { ReflectionLetter, ReflectionLetterDimension } from '../types';
import type { WeeklyAiReflectionSummary } from '../components/WeeklySummaryExport';

const DIMENSION_LABELS: Record<ReflectionLetterDimension, string> = {
  task: '任务',
  focus: '专注',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '习惯',
  journal: '日记',
  overall: '整体',
};

const DATA_STATUS_LABELS: Record<'sufficient' | 'limited', string> = {
  sufficient: '数据充足',
  limited: '样本较少',
};

const parseLetterTimestamp = (letter: ReflectionLetter): number => {
  const candidates = [letter.generatedAt, letter.updatedAt, letter.createdAt];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
};

/**
 * 从 `reflectionLetters` 中筛选与指定周次 `[weekStart, weekEnd]` 匹配或重叠的最新未删除周复盘信，
 * 转为 `WeeklySummaryExport` 可直接消费的 `WeeklyAiReflectionSummary`。
 */
export const resolveWeeklyReflectionExportSummary = (
  reflectionLetters: readonly ReflectionLetter[] | null | undefined,
  weekStart: string,
  weekEnd: string,
): WeeklyAiReflectionSummary | undefined => {
  if (!Array.isArray(reflectionLetters) || reflectionLetters.length === 0) {
    return undefined;
  }
  const start = weekStart.trim();
  const end = weekEnd.trim();
  if (!start || !end) {
    return undefined;
  }

  const matched = reflectionLetters.filter((letter) => {
    if (!letter || letter.deletedAt) return false;
    if (!letter.weekStart || !letter.weekEnd) return false;
    if (!Array.isArray(letter.observations) || letter.observations.length === 0) return false;
    return letter.weekStart <= end && letter.weekEnd >= start;
  });

  if (matched.length === 0) {
    return undefined;
  }

  matched.sort((left, right) => {
    const leftExact = left.weekStart === start && left.weekEnd === end ? 1 : 0;
    const rightExact = right.weekStart === start && right.weekEnd === end ? 1 : 0;
    if (leftExact !== rightExact) {
      return rightExact - leftExact;
    }
    return parseLetterTimestamp(right) - parseLetterTimestamp(left);
  });

  const latest = matched[0]!;
  const rawObservations: readonly ReflectionLetter['observations'][number][] = latest.observations;
  const observations = rawObservations
    .filter((obs) => Boolean(obs && typeof obs.text === 'string' && obs.text.trim()))
    .map((obs) => {
      const evidenceText = Array.isArray(obs.evidence)
        ? (obs.evidence as readonly string[])
            .map((item) => (typeof item === 'string' ? item.trim() : ''))
            .filter(Boolean)
            .join('；')
        : '';
      return {
        dimension: DIMENSION_LABELS[obs.dimension] ?? String(obs.dimension),
        status: DATA_STATUS_LABELS[obs.dataStatus] ?? String(obs.dataStatus),
        text: obs.text.trim(),
        ...(evidenceText ? { evidence: evidenceText } : {}),
      };
    });

  if (observations.length === 0) {
    return undefined;
  }

  const suggestedAction = latest.suggestedAction;
  const rawActionTitle = suggestedAction
    ? (
        suggestedAction.status === 'rewritten' && suggestedAction.rewrittenTitle?.trim()
          ? suggestedAction.rewrittenTitle.trim()
          : suggestedAction.title?.trim()
      )
    : '';
  const includeAction = Boolean(
    suggestedAction
    && suggestedAction.status !== 'rejected'
    && rawActionTitle,
  );
  const actionAccepted = Boolean(
    suggestedAction
    && (
      suggestedAction.status === 'confirmed'
      || suggestedAction.status === 'rewritten'
      || Boolean(suggestedAction.confirmedTaskId)
    ),
  );
  const encouragement = typeof latest.encouragement === 'string' ? latest.encouragement.trim() : '';

  return {
    observations,
    ...(includeAction ? { action: rawActionTitle, actionAccepted } : {}),
    ...(encouragement ? { encouragement } : {}),
  };
};
