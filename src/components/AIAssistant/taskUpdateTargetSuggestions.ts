import type { AIAssistantTaskUpdateCandidate } from '../../types/ai';
import type { Task } from '../../types';

export interface RankedTaskUpdateTarget {
  task: Task;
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
    .split(/[\s,，。！？!?:：;；、/\\|()[\]{}"'“”‘’<>《》]+/u)
    .flatMap((item) => {
      const normalized = normalizeText(item);
      if (normalized.length < 2) {
        return [];
      }

      return [normalized, ...buildFragments(normalized)];
    }),
));

const scoreTextMatch = (needle: string, haystack: string): number => {
  if (!needle || !haystack) {
    return 0;
  }

  if (haystack === needle) {
    return 1000;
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

  score += scoreTextMatch(hint, title);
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
