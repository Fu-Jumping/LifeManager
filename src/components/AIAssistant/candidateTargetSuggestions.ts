import type {
  AIAssistantFocusCandidate,
  AIAssistantHabitRecordCandidate,
} from '../../types/ai';
import type { Habit, Task } from '../../types';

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
  score += scoreTextMatch(hint, title);
  score += scoreTextMatch(sourceText, title);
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

const scoreHabitFromSourceText = (sourceText: string, habit: Habit): number => {
  const title = normalizeText(habit.title);
  const keywords = splitKeywords(sourceText);

  let score = 0;
  score += scoreTextMatch(sourceText, title);
  score += scoreKeywordMatches(keywords, title, 210);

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
