// 通用词眼停用名单（内容分拣专项 JT09 及其习惯侧扩展，2.1.33/2.1.34）：
// 任务/习惯名称里高频出现的词缀类词眼（「报告」「作业」「打卡」…）。它们单独
// 命中目标标题不构成目标把握——「开题报告」与「实验报告」只共享「报告」就被
// 判为同一任务并自动改库，是高危坏例；习惯侧同款碎片打分会把零依据的习惯
// 顶上确认推荐榜。
// 单一拥有者：任务目标评分（taskUpdateTargetSuggestions）、习惯/专注目标评分
// （candidateTargetSuggestions）与提案构建器弱信号歧义通道
// （aiActionProposalBuilder.resolveGenericAmbiguousTargets）三方消费；加词/删词
// 先改这里并同步两侧测试（名单是数据不是逻辑，误伤时按词回退）。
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

// 判定一个关键词是否属于停用名单。
export const isGenericTargetKeyword = (keyword: string): boolean =>
  GENERIC_TARGET_KEYWORD_SET.has(keyword.trim().toLocaleLowerCase());

const KEYWORD_SEPARATOR_PATTERN = /[\s,，。！？!?:：;；、/\\|()[\]{}"'“”‘’<>《》]+/u;

// 纯通用提示词：按标点切分后每个非空语段本身都是停用词（如「报告」「作业」）。
// 混合语段（如「交报告」「背单词练习」）不算——它仍保留碎片外的整段匹配通道。
export const isGenericOnlyHint = (hint: string): boolean => {
  const segments = hint
    .split(KEYWORD_SEPARATOR_PATTERN)
    .map((item) => item.trim().toLocaleLowerCase())
    .filter(Boolean);
  if (segments.length === 0) {
    return false;
  }
  return segments.every((segment) => GENERIC_TARGET_KEYWORD_SET.has(segment));
};
