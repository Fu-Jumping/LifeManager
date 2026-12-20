/**
 * capture 侧本地确定性提取器（2026-11-10 说法覆盖面 G3 收敛兜底）。
 *
 * 真实链路三轮回归实证：周期短语（recurringPhrase）、饮食数量（quantityText）、
 * 中文数字金额（cost）三类字段即使有提示词条目，模型填写收敛率也不稳定
 * （E13/E14/E17/E18 三跑未收敛）。按 datePhraseLexicon 的「本地词表优于模型自觉」
 * 同款哲学，本模块从用户原文确定性提取三类短语，由 parseInput 在归一化后就近
 * 标题锚定挂载到缺失字段的候选上；模型已填的字段一律不覆盖。
 *
 * 提取本身全部委托既有单一拥有者：周期换算复用 parseRecurringPhrase（recurringPhraseLexicon），
 * 中文数字复用 parseChineseNumber（datePhraseLexicon）。
 */

import { parseChineseNumber, resolveFirstDatePhrase } from './datePhraseLexicon';
import {
  findFirstDateRangePhrase,
  isExplicitDateRangePhrase,
  parseDateRangePhrase,
} from './dateRangePhraseLexicon';
import { parseRecurringPhrase, type AIAssistantRecurringRule } from './recurringPhraseLexicon';

export interface MatchedPhrase<T> {
  /** 命中的原文短语。 */
  phrase: string;
  /** 在原文中的起始下标（就近锚定用）。 */
  index: number;
  /** 换算结果（周期规则 / 数量文本 / 金额数值）。 */
  value: T;
}

const CN_NUM = '[0-9一二两三四五六七八九十百]+';

/** 周期短语候选形（命中后仍须过 parseRecurringPhrase 校验，保持单一换算拥有者）。 */
const RECURRING_PATTERNS: readonly RegExp[] = [
  /工作日/u,
  /每隔一天|每隔一日|隔天|隔日/u,
  /每两(?:周|星期|个星期)|每隔一(?:周|星期)/u,
  /每周[一二三四五六日天][至到]周?[一二三四五六日天]/u,
  new RegExp(`(?:每隔|每)(${CN_NUM})天`, 'u'),
  new RegExp(`(?:每隔|每)(${CN_NUM})(?:周|星期|个星期)`, 'u'),
  /每(?:周|星期)[一二三四五六日天]/u,
  /每个月|每月/u,
  /每周|每星期/u,
  /每天|每日/u,
];

export const findFirstRecurringPhrase = (text: string): MatchedPhrase<AIAssistantRecurringRule> | null => {
  let best: MatchedPhrase<AIAssistantRecurringRule> | null = null;
  for (const pattern of RECURRING_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) {
      continue;
    }
    const phrase = match[0];
    const rule = parseRecurringPhrase(phrase);
    if (!rule) {
      continue;
    }
    const index = match.index;
    if (!best || index < best.index) {
      best = { phrase, index, value: rule };
    }
  }
  return best;
};

/** 数量/分量短语：数量词 + 常见食物量词（碗/杯/瓶/罐/份/包/块/个/颗/根/片/盒/听）。 */
const QUANTITY_PATTERN = new RegExp(`(?:半|[0-9一二两三四五六七八九十几]+)(?:大|小|整)?(碗|杯|瓶|罐|份|包|块|个|颗|根|片|盒|听)`, 'u');

export const findQuantityPhrase = (text: string): MatchedPhrase<string> | null => {
  const match = QUANTITY_PATTERN.exec(text);
  if (!match) {
    return null;
  }
  return { phrase: match[0], index: match.index, value: match[0] };
};

/** 中文数字金额：「二十三块五」「八块」「花了15元」；小数位仅认常见口播（五/半/单数字）。 */
const AMOUNT_PATTERN = new RegExp(`(?:花了|花了大约|大约花了)?(${CN_NUM})(块|元)(?:([五六七八九半一二三四])|([0-9]))?`, 'u');

export const findAmountPhrase = (text: string): MatchedPhrase<number> | null => {
  const match = AMOUNT_PATTERN.exec(text);
  if (!match?.[1]) {
    return null;
  }
  const integerPart = parseChineseNumber(match[1]);
  if (integerPart === null || integerPart <= 0 || integerPart > 100000) {
    return null;
  }
  let fractional = 0;
  if (match[3]) {
    if (match[3] === '半') {
      fractional = 0.5;
    } else {
      const digit = parseChineseNumber(match[3]);
      fractional = digit === null ? 0 : digit / 10;
    }
  } else if (match[4]) {
    fractional = Number.parseInt(match[4], 10) / 10;
  }
  const value = Math.round((integerPart + fractional) * 10) / 10;
  return { phrase: match[0], index: match.index, value };
};

/** 候选标题在原文中的位置（找不到时回退首 3 字）；用于就近锚定。 */
const locateTitleIndex = (userText: string, title: string): number => {
  const normalizedTitle = title.trim();
  if (!normalizedTitle) {
    return -1;
  }
  const direct = userText.indexOf(normalizedTitle);
  if (direct >= 0) {
    return direct;
  }
  const prefix = normalizedTitle.slice(0, Math.min(3, normalizedTitle.length));
  if (prefix.length >= 2) {
    const prefixIndex = userText.indexOf(prefix);
    if (prefixIndex >= 0) {
      return prefixIndex;
    }
  }
  return -1;
};

interface AttachableCandidate {
  /** 候选主文本（任务=标题，饮食=名称），用于原文就近定位。 */
  label: string;
  taken: boolean;
}

/**
 * 在候选列表中挑选距锚点最近的、尚未被占用的候选下标；主文本都定位不到时
 * 仅在唯一候选时挂载（避免多候选误挂）。
 */
const pickNearestCandidateIndex = (
  userText: string,
  anchorIndex: number,
  candidates: readonly AttachableCandidate[],
): number => {
  let nearest = -1;
  let nearestDistance = Number.POSITIVE_INFINITY;
  candidates.forEach((candidate, index) => {
    if (candidate.taken) {
      return;
    }
    const labelIndex = locateTitleIndex(userText, candidate.label);
    if (labelIndex < 0) {
      return;
    }
    const distance = Math.abs(labelIndex - anchorIndex);
    if (distance < nearestDistance) {
      nearest = index;
      nearestDistance = distance;
    }
  });
  if (nearest >= 0) {
    return nearest;
  }
  const available = candidates.reduce(
    (count, candidate) => (candidate.taken ? count : count + 1),
    0,
  );
  return available === 1 ? candidates.findIndex((candidate) => !candidate.taken) : -1;
};

/** 就近挂载结果（payload 不变式：模型已填字段一律不覆盖）。 */
export const applyCapturePhraseFallback = <
  Task extends {
    title: string;
    recurring?: unknown;
    planDate?: string;
    dateRange?: unknown;
    dateRangePhrase?: string;
  },
  Diet extends { name: string; quantityText?: string; cost?: number },
>(
  tasks: readonly Task[],
  dietCandidates: readonly Diet[],
  userText: string,
  options?: { anchorDate?: string },
): {
  tasks: readonly Task[];
  dietCandidates: readonly Diet[];
} => {
  let nextTasks = tasks;
  let nextDiet = dietCandidates;

  const recurring = findFirstRecurringPhrase(userText);
  if (recurring) {
    const flags = nextTasks.map((task) => ({
      label: task.title,
      taken: Boolean(task.recurring),
    }));
    const target = pickNearestCandidateIndex(userText, recurring.index, flags);
    if (target >= 0) {
      nextTasks = nextTasks.map((task, index) => (
        index === target
          ? { ...task, recurringPhrase: recurring.phrase, recurring: recurring.value }
          : task
      ));
    }
  }

  // 2026-11-11 R2：有限区间短语兜底（「11月12日到15日」「连续四天」）。
  // 与周期互斥：已被 recurring 占用的候选不挂区间（「每周一到周五」属周期语义）；
  // 显式区间与候选 planDate 冲突时视为另一件事跳过；纯时长短语与显式 planDate
  // 共存时以该 planDate 重算区间而非丢弃（AI-06）。
  const anchorDate = options?.anchorDate?.trim();
  if (anchorDate) {
    const range = findFirstDateRangePhrase(userText, anchorDate);
    if (range) {
      const isExplicitRange = isExplicitDateRangePhrase(range.phrase);
      const resolveTaskPlanAnchor = (planDate?: string): string | null => {
        const trimmed = planDate?.trim();
        if (!trimmed) {
          return null;
        }
        return resolveFirstDatePhrase(trimmed, anchorDate);
      };
      const flags = nextTasks.map((task) => {
        const existingPlanAnchor = resolveTaskPlanAnchor(task.planDate);
        const conflictsPlanDate = isExplicitRange && Boolean(
          existingPlanAnchor && existingPlanAnchor !== range.value.startDate,
        );
        return {
          label: task.title,
          taken: Boolean(task.recurring || task.dateRange || conflictsPlanDate),
        };
      });
      const target = pickNearestCandidateIndex(userText, range.index, flags);
      if (target >= 0) {
        nextTasks = nextTasks.map((task, index) => {
          if (index !== target) {
            return task;
          }
          const existingPlanAnchor = resolveTaskPlanAnchor(task.planDate);
          const resolvedRange = !isExplicitRange && existingPlanAnchor
            ? parseDateRangePhrase(range.phrase, existingPlanAnchor) ?? range.value
            : range.value;
          return {
            ...task,
            dateRangePhrase: range.phrase,
            dateRange: resolvedRange,
            // 区间任务以开始日为计划日期，保证列表 / 日历按开始日归档。
            ...(task.planDate?.trim() ? {} : { planDate: resolvedRange.startDate }),
          };
        });
      }
    }
  }

  // 金额短语优先（「二十三块五」的「块」不能同时当数量量词）：先取金额，
  // 数量短语与金额短语区间重叠时跳过数量挂载。
  const amount = findAmountPhrase(userText);
  const amountRange = amount ? [amount.index, amount.index + amount.phrase.length] : null;
  const overlapsAmount = (index: number, phraseLength: number): boolean => (
    amountRange !== null
    && index < amountRange[1]
    && amountRange[0] < index + phraseLength
  );

  const quantity = findQuantityPhrase(userText);
  if (quantity && !overlapsAmount(quantity.index, quantity.phrase.length)) {
    const flags = nextDiet.map((diet) => ({
      label: diet.name,
      taken: Boolean(diet.quantityText),
    }));
    const target = pickNearestCandidateIndex(userText, quantity.index, flags);
    if (target >= 0) {
      nextDiet = nextDiet.map((diet, index) => (
        index === target ? { ...diet, quantityText: quantity.value } : diet
      ));
    }
  }

  if (amount !== null && nextDiet.some((diet) => diet.cost === undefined)) {
    const flags = nextDiet.map((diet) => ({
      label: diet.name,
      taken: diet.cost !== undefined,
    }));
    const target = pickNearestCandidateIndex(userText, amount.index, flags);
    if (target >= 0) {
      nextDiet = nextDiet.map((diet, index) => (
        index === target && diet.cost === undefined ? { ...diet, cost: amount.value } : diet
      ));
    }
  }

  return { tasks: nextTasks, dietCandidates: nextDiet };
};

/**
 * 空日记草稿噪音守卫（2026-11-11 内容分拣三项观察处理③）。
 *
 * 真实链路观测（JT06/PB01）：任务类输入会偶发附带空 appendText 的
 * dailySummaryDraft（showInLibrary:false 形态）——落在 2.1.11 拍板保留的
 * 「仅可见性标记」语义上，不能在规范化层一刀切置空。本守卫按「本地词表优于
 * 模型自觉」哲学做窄判定：空文本 + 显式 showInLibrary:false 且用户输入不含
 * 日记/可见性意图词时，判为模型噪音并置空；含意图词（用户明确提到日记或
 * 可见性）的 visibility-only 语义原样保留。非空草稿、无标记空草稿（归
 * schemas.normalizeTextAppendDraft 管）均不受影响。
 */
export const JOURNAL_VISIBILITY_INTENT_PATTERN = /日记|隐藏|可见|显示/u;

export const stripSpuriousEmptyJournalDraft = <
  P extends { dailySummaryDraft?: { appendText?: string; showInLibrary?: boolean } | null },
>(
  payload: P,
  userText: string,
): P => {
  const draft = payload.dailySummaryDraft;
  if (!draft) {
    return payload;
  }
  if (draft.appendText?.trim()) {
    return payload;
  }
  if (draft.showInLibrary !== false) {
    return payload;
  }
  if (JOURNAL_VISIBILITY_INTENT_PATTERN.test(userText)) {
    return payload;
  }
  return { ...payload, dailySummaryDraft: null };
};
