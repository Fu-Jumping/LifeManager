import type { AIAssistantTaskUpdateCandidate } from '../../types/ai';
import type { Task } from '../../types';
import { isGenericOnlyHint, isGenericTargetKeyword } from '../../shared/ai/genericTargetKeywords';

export interface RankedTaskUpdateTarget {
  task: Task;
  score: number;
}

const normalizeText = (value: string | undefined): string =>
  (value ?? '').trim().toLocaleLowerCase();

// 通用词眼停用名单的单一拥有者在 src/shared/ai/genericTargetKeywords.ts
// （2.1.34 迁入：任务侧、习惯/专注侧评分与提案构建器三方共用）。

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
    .split(/[\s,，。！？!?:：;；、/\\|()[\]{}"'“”‘’<>《》]+/u)
    .flatMap((item) => {
      const normalized = normalizeText(item);
      if (normalized.length < 2) {
        return [];
      }

      return [normalized, ...buildFragments(normalized)];
    }),
    // 停用名单条目（整段或碎片）不进入关键词打分：单独命中不构成把握。
)).filter((keyword) => !isGenericTargetKeyword(keyword));

const scoreTextMatch = (needle: string, haystack: string, exactOnly = false): number => {
  if (!needle || !haystack) {
    return 0;
  }

  if (haystack === needle) {
    return 1000;
  }

  // 纯通用 hint 只认精确相等：包含/被含关系（「报告」⊂「实验报告」）对
  // 通用词眼不构成把握，是 JT09 同款错认的整串通道。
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

const scoreTask = (
  candidate: AIAssistantTaskUpdateCandidate,
  task: Task,
): number => {
  const hint = normalizeText(candidate.targetHint);
  const nextTitle = normalizeText(candidate.title);
  const title = normalizeText(task.title);
  const description = normalizeText(task.description);
  const hintKeywords = splitKeywords(hint);
  const nextTitleKeywords = splitKeywords(nextTitle);

  let score = 0;

  score += scoreTextMatch(hint, title, isGenericOnlyHint(hint));
  score += scoreTextMatch(nextTitle, title);
  score += scoreKeywordMatches(hintKeywords, title, 220);
  score += scoreKeywordMatches(hintKeywords, description, 35);
  score += scoreKeywordMatches(nextTitleKeywords, title, 150);
  score += scoreKeywordMatches(nextTitleKeywords, description, 30);

  if (candidate.scene && candidate.scene !== 'habit' && task.scene === candidate.scene) {
    score += 80;
  }

  if (
    candidate.planDate
    && [task.planDate, task.startDate, task.endDate].some((value) => value === candidate.planDate)
  ) {
    score += 60;
  }

  if (task.status !== 'completed') {
    score += 15;
  }

  return score;
};

const compareRecency = (left: Task, right: Task): number =>
  right.updatedAt.localeCompare(left.updatedAt);

export const rankTaskUpdateTargets = (
  candidate: AIAssistantTaskUpdateCandidate,
  tasks: Task[],
): RankedTaskUpdateTarget[] => tasks
  .map((task) => ({
    task,
    score: scoreTask(candidate, task),
  }))
  .sort((left, right) => (
    right.score - left.score
    || compareRecency(left.task, right.task)
    || left.task.title.localeCompare(right.task.title, 'zh-CN')
  ));
