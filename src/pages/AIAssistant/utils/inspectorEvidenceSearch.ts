import { EVIDENCE_SOURCE_TYPE_LABELS } from '../../../components/AIAssistant/chatCardUtils';
import { stripMarkdownToPlainText } from '../../../utils/markdownPlainText';
import type { DBData } from '../../../types';

export type InspectorEvidenceSourceType =
  | 'task'
  | 'journal'
  | 'weeklyReview'
  | 'sleepRecord'
  | 'dietRecord'
  | 'habit';

export interface InspectorEvidenceItem {
  id: string;
  sourceType: InspectorEvidenceSourceType;
  title: string;
  summary: string;
  date?: string;
  excerpt?: string;
}

export interface InspectorEvidenceSearchResult {
  query: string;
  items: InspectorEvidenceItem[];
}

export const INSPECTOR_EVIDENCE_SOURCE_LABELS: Record<InspectorEvidenceSourceType, string> = {
  task: EVIDENCE_SOURCE_TYPE_LABELS.task,
  journal: EVIDENCE_SOURCE_TYPE_LABELS.journal,
  weeklyReview: EVIDENCE_SOURCE_TYPE_LABELS.weeklyReview,
  sleepRecord: EVIDENCE_SOURCE_TYPE_LABELS.sleepRecord,
  dietRecord: EVIDENCE_SOURCE_TYPE_LABELS.dietRecord,
  habit: EVIDENCE_SOURCE_TYPE_LABELS.habit,
};

const MEAL_LABELS: Record<string, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
};

const MAX_EXCERPT_CHARS = 120;
const DEFAULT_SEARCH_LIMIT = 20;

const tokenizeQuery = (rawQuery: string): string[] => {
  const normalized = rawQuery.trim().toLowerCase();
  if (!normalized) {
    return [];
  }
  const parts = normalized
    .split(/[\s,，。；;、！？?!：:()（）【】[\]]+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return parts.length === 1 ? [parts[0]!] : [normalized];
  }
  const unique = new Set<string>(parts);
  unique.add(normalized);
  return [...unique];
};

const scoreFields = (
  fields: ReadonlyArray<string>,
  tokens: readonly string[],
): number => {
  if (fields.length === 0) {
    return 0;
  }
  // 按字段分别匹配（用换行分隔并拒绝跨字段整句伪命中，AI-165）。
  const loweredFields = fields.map((field) => field.toLowerCase());
  let score = 0;
  for (const token of tokens) {
    if (loweredFields.some((field) => field.includes(token))) {
      score += 1;
    }
  }
  return score;
};

const buildExcerpt = (text: string, tokens: readonly string[]): string | undefined => {
  const compact = stripMarkdownToPlainText(text).replace(/\s+/g, ' ').trim();
  if (!compact) {
    return undefined;
  }
  const lower = compact.toLowerCase();
  let matchIndex = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx >= 0 && (matchIndex < 0 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }
  if (compact.length <= MAX_EXCERPT_CHARS) {
    return compact;
  }
  const start = matchIndex > 32 ? matchIndex - 24 : 0;
  const slice = compact.slice(start, start + MAX_EXCERPT_CHARS);
  return `${start > 0 ? '…' : ''}${slice}${start + MAX_EXCERPT_CHARS < compact.length ? '…' : ''}`;
};

interface ScoredEvidenceItem {
  item: InspectorEvidenceItem;
  score: number;
  sortDate: string;
  excerptSource?: string;
  summaryMarkdownSource?: string;
  summaryFallback?: string;
}

/**
 * 面向工作台「依据」页签的轻量只读本地检索（不依赖旧版 aiAssistantContextPack 或 aiMemoryRepository）。
 */
export const searchLocalEvidence = (
  snapshot: Partial<DBData> | null | undefined,
  rawQuery: string,
  options?: { limit?: number },
): InspectorEvidenceSearchResult => {
  const query = rawQuery.trim();
  const tokens = tokenizeQuery(query);
  if (!snapshot || tokens.length === 0) {
    return { query, items: [] };
  }

  const limit = Math.max(1, options?.limit ?? DEFAULT_SEARCH_LIMIT);
  const scored: ScoredEvidenceItem[] = [];

  const pushIfMatched = (
    item: InspectorEvidenceItem,
    searchableParts: Array<string | undefined | null>,
    excerptSource?: string,
    summaryMeta?: { markdownSource?: string; fallback?: string },
  ) => {
    const fields = searchableParts
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .map((part) => stripMarkdownToPlainText(part) || part);
    if (fields.length === 0) {
      return;
    }
    const score = scoreFields(fields, tokens);
    if (score <= 0) {
      return;
    }
    scored.push({
      item,
      score,
      sortDate: item.date ?? '',
      ...(excerptSource ? { excerptSource } : {}),
      ...(summaryMeta?.markdownSource ? { summaryMarkdownSource: summaryMeta.markdownSource } : {}),
      ...(summaryMeta?.fallback ? { summaryFallback: summaryMeta.fallback } : {}),
    });
  };

  for (const task of snapshot.tasks ?? []) {
    if (task.deletedAt || task.archived) continue;
    const date = task.planDate || task.startDate || task.endDate;
    const statusLabel =
      task.status === 'completed'
        ? '已完成'
        : task.status === 'blocked'
          ? '受阻'
          : task.status === 'in_review'
            ? '复核中'
            : '待办';
    pushIfMatched(
      {
        id: `task:${task.id}`,
        sourceType: 'task',
        title: task.title || '未命名任务',
        summary: [statusLabel, date ? `日期 ${date}` : ''].filter(Boolean).join(' · '),
        ...(date ? { date } : {}),
      },
      [task.title, task.description, date],
      task.description,
    );
  }

  for (const [dateKey, journal] of Object.entries(snapshot.journals ?? {})) {
    if (!journal) continue;
    const date = journal.date || dateKey;
    const lifeLog = journal.lifeLog ?? '';
    pushIfMatched(
      {
        id: `journal:${date}`,
        sourceType: 'journal',
        title: `${date} 日记`,
        summary: journal.mood ? `心情：${journal.mood}` : '每日记录',
        date,
      },
      [date, journal.mood, lifeLog],
      lifeLog,
    );
  }

  for (const review of snapshot.weeklyReviews ?? []) {
    if (review.deletedAt) continue;
    const rangeLabel = `${review.startDate} 至 ${review.endDate}`;
    const body = [review.content, review.nextWeekPlan].filter(Boolean).join('\n');
    pushIfMatched(
      {
        id: `weeklyReview:${review.id}`,
        sourceType: 'weeklyReview',
        title: `周回顾（${rangeLabel}）`,
        summary: '周期总结记录',
        date: review.endDate || review.startDate,
      },
      [review.startDate, review.endDate, review.content, review.nextWeekPlan],
      body,
      { markdownSource: review.content, fallback: '周期总结记录' },
    );
  }

  for (const sleep of snapshot.sleepRecords ?? []) {
    if (sleep.deletedAt) continue;
    const tags = (sleep.tags ?? []).join(' ');
    const summaryParts = [
      sleep.bedTime && sleep.wakeTime ? `${sleep.bedTime} - ${sleep.wakeTime}` : '',
      typeof sleep.duration === 'number' ? `${sleep.duration} 分钟` : '',
      tags ? `标签：${tags}` : '',
    ].filter(Boolean);
    pushIfMatched(
      {
        id: `sleep:${sleep.id}`,
        sourceType: 'sleepRecord',
        title: `${sleep.date} 睡眠记录`,
        summary: summaryParts.join(' · ') || '睡眠记录',
        date: sleep.date,
      },
      [sleep.date, sleep.bedTime, sleep.wakeTime, sleep.memo, tags],
      sleep.memo,
    );
  }

  for (const diet of snapshot.dietRecords ?? []) {
    if (diet.deletedAt) continue;
    const mealLabel = diet.type ? (MEAL_LABELS[diet.type] ?? diet.type) : '';
    const tags = (diet.tags ?? []).join(' ');
    pushIfMatched(
      {
        id: `diet:${diet.id}`,
        sourceType: 'dietRecord',
        title: diet.name || '饮食记录',
        summary: [mealLabel, diet.time ?? '', diet.date].filter(Boolean).join(' · '),
        date: diet.date,
      },
      [diet.name, mealLabel, diet.date, tags],
      tags || undefined,
    );
  }

  for (const habit of snapshot.habits ?? []) {
    if (habit.deletedAt || habit.archived) continue;
    const goalText = habit.goal && habit.unit ? `目标 ${habit.goal} ${habit.unit}` : '日常习惯';
    pushIfMatched(
      {
        id: `habit:${habit.id}`,
        sourceType: 'habit',
        title: habit.title || '习惯',
        summary: goalText,
      },
      [habit.title, habit.unit],
    );
  }

  scored.sort((left, right) => (
    right.score - left.score
    || right.sortDate.localeCompare(left.sortDate)
    || left.item.title.localeCompare(right.item.title, 'zh-CN')
  ));

  return {
    query,
    items: scored.slice(0, limit).map((entry) => {
      // 仅对最终命中的前 limit 条记录做摘要与摘录 Markdown 剥离，避免未命中记录空耗（AI-164）。
      const summary = entry.summaryMarkdownSource
        ? (stripMarkdownToPlainText(entry.summaryMarkdownSource).slice(0, 60) || entry.summaryFallback || entry.item.summary)
        : entry.item.summary;
      const excerpt = entry.excerptSource ? buildExcerpt(entry.excerptSource, tokens) : undefined;
      return {
        ...entry.item,
        summary,
        ...(excerpt ? { excerpt } : {}),
      };
    }),
  };
};
