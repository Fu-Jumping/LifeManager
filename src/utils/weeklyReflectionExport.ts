// src/utils/weeklyReflectionExport.ts
// 共享周复盘导出摘要纯函数：严格对齐 WeeklySummaryExport.tsx 与共享聚合层的 WeeklyAiReflectionSummary 定义。

import type { ReflectionLetter, ReflectionLetterDimension } from '../types';
import type { WeeklyAiReflectionSummary } from '../shared/summaryAggregation/types';
import { diffCalendarDaysUtc, isValidCalendarDate } from './logicalDate';

export type { WeeklyAiReflectionSummary };

const MIN_REFLECTION_OVERLAP_DAYS = 4;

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

const computeInclusiveOverlapDays = (
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): number => {
  const overlapStart = aStart > bStart ? aStart : bStart;
  const overlapEnd = aEnd < bEnd ? aEnd : bEnd;
  if (overlapStart > overlapEnd) {
    return 0;
  }
  const diff = diffCalendarDaysUtc(overlapStart, overlapEnd);
  return diff === null ? 0 : diff + 1;
};

const hasNonEmptyObservation = (letter: ReflectionLetter): boolean => {
  if (!Array.isArray(letter.observations) || letter.observations.length === 0) {
    return false;
  }
  return letter.observations.some(
    (obs) => Boolean(obs && typeof obs.text === 'string' && obs.text.trim().length > 0),
  );
};

interface MatchedReflectionCandidate {
  letter: ReflectionLetter;
  windowStart: string;
  windowEnd: string;
  isExactMatch: boolean;
  overlapDays: number;
  timestamp: number;
}

/**
 * DC-06：从 `reflectionLetters` 中筛选与指定周次 `[weekStart, weekEnd]` 匹配的最新未删除周复盘信：
 * - 严格校验 `weekStart` / `weekEnd` 合法日期，并要求至少 1 条非空 `obs.text.trim()`；
 * - 精确匹配优先；非精确匹配要求重叠天数 ≥ 4 天（防止滚动 7 天仅 1 天跨界串周）；
 * - 按「精确匹配 > 重叠天数 > 时间戳」排序，并显式返回 `windowStart` / `windowEnd` / `isExactMatch`。
 */
export const resolveWeeklyReflectionExportSummary = (
  reflectionLetters: readonly ReflectionLetter[] | null | undefined,
  weekStart: string,
  weekEnd: string,
): WeeklyAiReflectionSummary | undefined => {
  if (!Array.isArray(reflectionLetters) || reflectionLetters.length === 0) {
    return undefined;
  }
  const start = typeof weekStart === 'string' ? weekStart.trim() : '';
  const end = typeof weekEnd === 'string' ? weekEnd.trim() : '';
  if (!isValidCalendarDate(start) || !isValidCalendarDate(end) || start > end) {
    return undefined;
  }

  const matched: MatchedReflectionCandidate[] = [];
  for (const letter of reflectionLetters) {
    if (!letter || letter.deletedAt) continue;
    if (typeof letter.weekStart !== 'string' || typeof letter.weekEnd !== 'string') continue;
    const lStart = letter.weekStart.trim();
    const lEnd = letter.weekEnd.trim();
    if (!isValidCalendarDate(lStart) || !isValidCalendarDate(lEnd) || lStart > lEnd) continue;
    if (!hasNonEmptyObservation(letter)) continue;

    const isExactMatch = lStart === start && lEnd === end;
    const overlapDays = computeInclusiveOverlapDays(lStart, lEnd, start, end);
    if (!isExactMatch && overlapDays < MIN_REFLECTION_OVERLAP_DAYS) {
      continue;
    }

    matched.push({
      letter,
      windowStart: lStart,
      windowEnd: lEnd,
      isExactMatch,
      overlapDays,
      timestamp: parseLetterTimestamp(letter),
    });
  }

  if (matched.length === 0) {
    return undefined;
  }

  matched.sort((left, right) => {
    if (left.isExactMatch !== right.isExactMatch) {
      return right.isExactMatch ? 1 : -1;
    }
    if (left.overlapDays !== right.overlapDays) {
      return right.overlapDays - left.overlapDays;
    }
    return right.timestamp - left.timestamp;
  });

  const best = matched[0]!;
  const latest = best.letter;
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
      const dimensionLabel = Object.prototype.hasOwnProperty.call(DIMENSION_LABELS, obs.dimension)
        ? DIMENSION_LABELS[obs.dimension]
        : String(obs.dimension);
      const statusLabel = Object.prototype.hasOwnProperty.call(DATA_STATUS_LABELS, obs.dataStatus)
        ? DATA_STATUS_LABELS[obs.dataStatus]
        : String(obs.dataStatus);
      return {
        dimension: dimensionLabel,
        status: statusLabel,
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
    windowStart: best.windowStart,
    windowEnd: best.windowEnd,
    isExactMatch: best.isExactMatch,
  };
};
