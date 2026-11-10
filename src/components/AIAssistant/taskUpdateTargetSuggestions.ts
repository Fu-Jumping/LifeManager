import type { AIAssistantTaskUpdateCandidate } from '../../types/ai';
import type { Task } from '../../types';

export interface RankedTaskUpdateTarget {
  task: Task;
  score: number;
}

const normalizeText = (value: string | undefined): string =>
  (value ?? '').trim().toLocaleLowerCase();

// 通用词眼停用名单（JT09）：任务名里高频出现的词缀类词眼（「报告」「作业」…）。
// 它们单独命中任务标题不构成目标把握——「开题报告」与「实验报告」只共享
// 「报告」就被判为同一任务并自动改库，是内容分拣专项探索的高危坏例。
// 单一拥有者：本文件的碎片打分与纯通用 hint 判定都消费这里；加词/删词先改
// 这里并同步本文件测试（名单是数据不是逻辑，误伤时按词回退）。
export const GENERIC_TARGET_KEYWORDS = [
  '报告',
  '作业',
  '论文',
  '练习',
  '复习',
  '考试',
  '汇报',
  '总结',
  '打卡',
] as const;

const GENERIC_TARGET_KEYWORD_SET = new Set<string>(GENERIC_TARGET_KEYWORDS);

// 供提案构建器的通用词眼弱信号歧义通道复用（resolveGenericAmbiguousTargets）：
// 判定一个关键词是否属于停用名单。
export const isGenericTargetKeyword = (keyword: string): boolean =>
  GENERIC_TARGET_KEYWORD_SET.has(keyword.trim().toLocaleLowerCase());

// 纯通用 hint：按标点切分后每个非空语段本身都是停用词（如「报告」「作业」）。
// 混合语段（如「交报告」）不算——它仍保留碎片外的整段匹配通道。
const isGenericOnlyHint = (hint: string): boolean => {
  const segments = hint
    .split(/[\s,，。！？!?:：;；、/\\|()[\]{}"'“”‘’<>《》]+/u)
    .map((item) => normalizeText(item))
    .filter(Boolean);
  if (segments.length === 0) {
    return false;
  }
  return segments.every((segment) => GENERIC_TARGET_KEYWORD_SET.has(segment));
};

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
)).filter((keyword) => !GENERIC_TARGET_KEYWORD_SET.has(keyword));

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
