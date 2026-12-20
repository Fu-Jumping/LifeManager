import type { AIMemoryCard, AIMemoryKind } from '../types/ai';
import { formatLocalDateFromIso } from '../utils/logicalDate';

export type PendingMemoryReminderSurface =
  | 'daily-summary'
  | 'task-manager'
  | 'calendar'
  | 'weekly-review';

export interface PendingMemoryReminderItem {
  id: string;
  title: string;
  summary: string;
  kind: AIMemoryKind;
  confidence: number;
  riskLevel: AIMemoryCard['riskLevel'];
  sourceLabel?: string;
  sourceDate?: string;
}

export interface PendingMemoryReminder {
  headline: string;
  detail: string;
  totalPendingCount: number;
  items: PendingMemoryReminderItem[];
}

const DAILY_SUMMARY_KIND_WEIGHT: Record<AIMemoryKind, number> = {
  routine: 6,
  stable_constraint: 5,
  effective_method: 5,
  recurring_blocker: 4,
  preference: 3,
  long_term_goal: 2,
  academic_context: 1,
};

const TASK_MANAGER_KIND_WEIGHT: Record<AIMemoryKind, number> = {
  recurring_blocker: 6,
  effective_method: 5,
  stable_constraint: 5,
  long_term_goal: 4,
  academic_context: 4,
  routine: 3,
  preference: 2,
};

const WEEKLY_REVIEW_KIND_WEIGHT: Record<AIMemoryKind, number> = {
  recurring_blocker: 6,
  effective_method: 5,
  academic_context: 5,
  long_term_goal: 4,
  routine: 3,
  stable_constraint: 3,
  preference: 2,
};

const CALENDAR_KIND_WEIGHT: Record<AIMemoryKind, number> = {
  academic_context: 6,
  recurring_blocker: 5,
  effective_method: 5,
  long_term_goal: 4,
  routine: 3,
  stable_constraint: 3,
  preference: 2,
};

const REMINDER_COPY: Record<PendingMemoryReminderSurface, {
  headline: (count: number) => string;
  detail: string;
}> = {
  'daily-summary': {
    headline: (count) => `有 ${count} 条待确认记忆，可能影响今天收口和明日计划`,
    detail: '待确认记忆只用于提醒和追问，不会直接作为已确认事实进入正式回看或建议。',
  },
  'task-manager': {
    headline: (count) => `有 ${count} 条待确认记忆，可能影响任务拆分和优先级判断`,
    detail: '这些线索可以辅助你排任务和学业推进，但确认前不会自动驱动任何正式任务改动。',
  },
  calendar: {
    headline: (count) => `有 ${count} 条待确认记忆，建议先补全后再做本周整理`,
    detail: '周历里的待确认记忆会优先用于提醒本周安排和学业推进线索，确认前不会进入正式长期记忆。',
  },
  'weekly-review': {
    headline: (count) => `有 ${count} 条待确认记忆，适合结合本周回顾一起确认`,
    detail: '可以把它们当作本周复盘的候选线索；只有确认后，才会进入正式长期记忆和后续回看。',
  },
};

const parseDayStamp = (value?: string | null): number => {
  if (!value) {
    return 0;
  }

  const localDate = formatLocalDateFromIso(value);
  const match = localDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return 0;
  }

  return Number(`${match[1]}${match[2]}${match[3]}`);
};

const daysBetween = (left?: string | null, right?: string | null): number => {
  const leftStamp = parseDayStamp(left);
  const rightStamp = parseDayStamp(right);
  if (!leftStamp || !rightStamp) {
    return Number.POSITIVE_INFINITY;
  }

  const leftDate = new Date(`${String(leftStamp).slice(0, 4)}-${String(leftStamp).slice(4, 6)}-${String(leftStamp).slice(6, 8)}T00:00:00.000Z`);
  const rightDate = new Date(`${String(rightStamp).slice(0, 4)}-${String(rightStamp).slice(4, 6)}-${String(rightStamp).slice(6, 8)}T00:00:00.000Z`);
  return Math.abs(Math.round((leftDate.getTime() - rightDate.getTime()) / 86400000));
};

const getKindWeight = (
  surface: PendingMemoryReminderSurface,
  kind: AIMemoryKind,
): number => {
  if (surface === 'daily-summary') {
    return DAILY_SUMMARY_KIND_WEIGHT[kind];
  }

  if (surface === 'task-manager') {
    return TASK_MANAGER_KIND_WEIGHT[kind];
  }

  if (surface === 'calendar') {
    return CALENDAR_KIND_WEIGHT[kind];
  }

  return WEEKLY_REVIEW_KIND_WEIGHT[kind];
};

const getLatestSourceRef = (card: AIMemoryCard) => (
  [...card.sourceRefs].sort((left, right) => parseDayStamp(right.date) - parseDayStamp(left.date))[0]
);

const scorePendingCard = (
  card: AIMemoryCard,
  options: {
    surface: PendingMemoryReminderSurface;
    activeDate?: string;
    weekStart?: string;
    weekEnd?: string;
  },
): number => {
  let score = getKindWeight(options.surface, card.kind);
  const latestSource = getLatestSourceRef(card);
  const latestSourceDate = latestSource?.date;
  const referenceDate = options.activeDate;

  if (options.surface === 'weekly-review') {
    if (
      latestSourceDate
      && options.weekStart
      && options.weekEnd
      && latestSourceDate >= options.weekStart
      && latestSourceDate <= options.weekEnd
    ) {
      score += 6;
    }
  } else if (referenceDate) {
    const sourceDistance = daysBetween(latestSourceDate, referenceDate);
    if (sourceDistance <= 1) {
      score += 5;
    } else if (sourceDistance <= 3) {
      score += 3;
    }

    const usageDistance = daysBetween(card.lastUsedAt, referenceDate);
    if (usageDistance <= 1) {
      score += 4;
    } else if (usageDistance <= 3) {
      score += 2;
    }
  }

  const updatedDistance = daysBetween(card.updatedAt, referenceDate ?? options.weekEnd);
  if (updatedDistance <= 3) {
    score += 2;
  } else if (updatedDistance <= 7) {
    score += 1;
  }

  return score;
};

export const buildPendingMemoryReminder = (
  cards: AIMemoryCard[] | undefined,
  options: {
    surface: PendingMemoryReminderSurface;
    activeDate?: string;
    weekStart?: string;
    weekEnd?: string;
  },
): PendingMemoryReminder | null => {
  const pendingCards = (cards ?? [])
    .filter((card) => card.status === 'pending' && !card.deletedAt);

  if (pendingCards.length === 0) {
    return null;
  }

  const items = pendingCards
    .slice()
    .sort((left, right) => {
      const scoreDiff = scorePendingCard(right, options) - scorePendingCard(left, options);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }

      return parseDayStamp(right.updatedAt) - parseDayStamp(left.updatedAt);
    })
    .slice(0, 3)
    .map((card) => {
      const latestSource = getLatestSourceRef(card);
      return {
        id: card.id,
        title: card.title,
        summary: card.summary,
        kind: card.kind,
        confidence: card.confidence,
        riskLevel: card.riskLevel,
        ...(latestSource?.label ? { sourceLabel: latestSource.label } : {}),
        ...(latestSource?.date ? { sourceDate: latestSource.date } : {}),
      } satisfies PendingMemoryReminderItem;
    });

  const copy = REMINDER_COPY[options.surface];
  return {
    headline: copy.headline(pendingCards.length),
    detail: copy.detail,
    totalPendingCount: pendingCards.length,
    items,
  };
};
