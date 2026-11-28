import type {
  AIAssistantFocusCandidate,
  AIAssistantHabitRecordCandidate,
} from '../../types/ai';
import type { Habit, Task } from '../../types';
import { isGenericOnlyHint, isGenericTargetKeyword } from '../../shared/ai/genericTargetKeywords';

export interface RankedTaskTarget {
  task: Task;
  score: number;
}

export interface RankedHabitTarget {
  habit: Habit;
  score: number;
}

const normalizeText = (value: string | undefined): string =>
  (value ?? '').trim().toLocaleLowerCase();

const buildFragments = (value: string): string[] => {
  if (value.length < 3) {
    return [];
  }

  const fragments: string[] = [];
  for (let index = 0; index < value.length - 1; index += 1) {
    fragments.push(value.slice(index, index + 2));
  }

  return fragments.filter((item) => item.trim().length >= 2);
};

const splitKeywords = (value: string): string[] => Array.from(new Set(
  value
    .split(/[\s,，。：！?？；;、\\|()[\]{}"'“”‘’<>《》]+/u)
    .flatMap((item) => {
      const normalized = normalizeText(item);
      if (normalized.length < 2) {
        return [];
      }

      return [normalized, ...buildFragments(normalized)];
    }),
    // 通用词眼停用名单（2.1.34）：与任务目标评分同语义，单独命中不构成把握，
    // 避免零依据的习惯/任务仅靠「打卡/练习」类词缀上榜确认推荐。
)).filter((keyword) => !isGenericTargetKeyword(keyword));

const scoreTextMatch = (needle: string, haystack: string, exactOnly = false): number => {
  if (!needle || !haystack) {
    return 0;
  }

  if (haystack === needle) {
    return 1000;
  }

  // 纯通用提示词只认精确相等：包含/被含关系对通用词眼不构成把握（JT09 同款）。
  if (exactOnly) {
    return 0;
  }

  if (haystack.includes(needle)) {
    return 700;
  }

  if (needle.includes(haystack) && haystack.length >= 2) {
    return 420;
  }

  return 0;
};

const scoreKeywordMatches = (keywords: string[], haystack: string, weight: number): number =>
  keywords.reduce((total, keyword) => (
    haystack.includes(keyword) ? total + weight : total
  ), 0);

const compareTaskRecency = (left: Task, right: Task): number =>
  right.updatedAt.localeCompare(left.updatedAt);

const compareHabitRecency = (left: Habit, right: Habit): number =>
  (right.updatedAt ?? right.createdAt).localeCompare(left.updatedAt ?? left.createdAt);

const scoreFocusTask = (
  candidate: AIAssistantFocusCandidate,
  task: Task,
): number => {
  const hint = normalizeText(candidate.taskTargetHint);
  const sourceText = normalizeText(
    [
      candidate.taskTargetHint,
      candidate.tag,
      candidate.content,
    ].filter(Boolean).join(' '),
  );
  const title = normalizeText(task.title);
  const description = normalizeText(task.description);
  const keywords = splitKeywords(sourceText);

  let score = 0;
  score += scoreTextMatch(hint, title, isGenericOnlyHint(hint));
  score += scoreTextMatch(sourceText, title, isGenericOnlyHint(sourceText));
  score += scoreKeywordMatches(keywords, title, 180);
  score += scoreKeywordMatches(keywords, description, 35);

  if (candidate.date && [task.planDate, task.startDate, task.endDate].some((value) => value === candidate.date)) {
    score += 45;
  }

  if (task.status !== 'completed') {
    score += 15;
  }

  return score;
};

// 2026-11-10 说法覆盖面 G2（E53/E55 根因）：俗称/同域活动与习惯名零词面交集
// （「撸了会儿铁」↔「运动」）时打分恒 0，绑定失败后模型漂成闲聊或幻影任务。
// 此处在打分层做同域词表加分（只是加分，不替代提示词条目的绑定语义）。
const HABIT_DOMAIN_SYNONYMS: readonly { readonly title: string; readonly synonyms: readonly string[] }[] = [
  { title: '运动', synonyms: ['撸铁', '健身', '力量训练', '晨跑', '夜跑', '跑步', '打球', '游泳', '跳绳'] },
  { title: '背单词', synonyms: ['背词', '背了', '单词'] },
  { title: '早起', synonyms: ['起床', '晨起'] },
];

const habitDomainBoost = (sourceText: string, habitTitle: string): number => {
  const normalizedTitle = normalizeText(habitTitle);
  // 「撸了会儿铁」这类口语夹填充词（了/会儿/一下），先剥离再比对同域词。
  const compactSource = normalizeText(sourceText).replace(/了|会儿|一下/gu, '');
  const matched = HABIT_DOMAIN_SYNONYMS.some((entry) => (
    entry.synonyms.some((synonym) => compactSource.includes(normalizeText(synonym)))
    && normalizedTitle.includes(normalizeText(entry.title))
  ));
  return matched ? 150 : 0;
};

const scoreHabitFromSourceText = (sourceText: string, habit: Habit): number => {
  const title = normalizeText(habit.title);
  const keywords = splitKeywords(sourceText);

  let score = 0;
  score += scoreTextMatch(sourceText, title, isGenericOnlyHint(sourceText));
  score += scoreKeywordMatches(keywords, title, 210);
  score += habitDomainBoost(sourceText, habit.title);

  return score;
};

export const rankFocusTaskTargets = (
  candidate: AIAssistantFocusCandidate,
  tasks: Task[],
): RankedTaskTarget[] => tasks
  .map((task) => ({
    task,
    score: scoreFocusTask(candidate, task),
  }))
  .sort((left, right) => (
    right.score - left.score
    || compareTaskRecency(left.task, right.task)
    || left.task.title.localeCompare(right.task.title, 'zh-CN')
  ));

export const rankFocusHabitTargets = (
  candidate: AIAssistantFocusCandidate,
  habits: Habit[],
): RankedHabitTarget[] => {
  const sourceText = normalizeText(
    [
      candidate.habitTargetHint,
      candidate.tag,
      candidate.content,
    ].filter(Boolean).join(' '),
  );

  return habits
    .map((habit) => ({
      habit,
      score: scoreHabitFromSourceText(sourceText, habit),
    }))
    .sort((left, right) => (
      right.score - left.score
      || compareHabitRecency(left.habit, right.habit)
      || left.habit.title.localeCompare(right.habit.title, 'zh-CN')
    ));
};

export const rankHabitRecordTargets = (
  candidate: AIAssistantHabitRecordCandidate,
  habits: Habit[],
): RankedHabitTarget[] => {
  const sourceText = normalizeText(
    [
      candidate.habitTargetHint,
      candidate.note,
    ].filter(Boolean).join(' '),
  );

  return habits
    .map((habit) => ({
      habit,
      score: scoreHabitFromSourceText(sourceText, habit),
    }))
    .sort((left, right) => (
      right.score - left.score
      || compareHabitRecency(left.habit, right.habit)
      || left.habit.title.localeCompare(right.habit.title, 'zh-CN')
    ));
};
