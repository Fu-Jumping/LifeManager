import {
  ADVICE_INTENT_PATTERN,
  ADVICE_NOUN_GUARD_PATTERN,
  BARE_REFLECTION_PATTERN,
  EMOTIONAL_SUPPORT_PATTERN,
  EXPLICIT_REFLECTION_NOUN_PATTERN,
  MENTIONS_LOCAL_RECORDS_PATTERN,
  NON_REFLECTION_OBJECT_PATTERN,
  RECORD_INTENT_PATTERN,
  REFLECTION_REWRITE_PATTERN,
  RECALL_QUESTION_PATTERN_1,
  RECALL_QUESTION_PATTERN_2,
  RECALL_QUESTION_PATTERN_3,
  RECALL_QUESTION_PATTERN_4,
  RECALL_QUESTION_PATTERN_5,
  STRONG_EXTERNAL_SEARCH_PATTERN,
  WEAK_EXTERNAL_SEARCH_PATTERN,
  WRITING_GENRE_NOUN_PATTERN,
  WRITING_REQUEST_PATTERN,
  WRITING_TASK_NOUN_PATTERN,
} from './aiChat/intentVocabulary';

/**
 * 意图路由（阶段 3 R2，根治 M5/M6 的路由侧）：
 * - AI_ROUTE_ORDER 显式声明九路由 + capture 兜底的判定顺序，顺序断言单测锁定
 *   （此前优先级 = 1320 行文件里 if 的排列顺序，插错位置无编译期报错）。
 * - 门谓词（gate）是纯文本函数，从词表单一拥有者取词；探测（probe）是昂贵试探
 *   （动作提案/本地查询「先构建、零结果落空」），仍留在编排器（依赖 deps/input）。
 * - 影子对拍纪律：切换默认分派方式前，本模块与旧 if 链并行对拍两轮全绿。
 */

export const AI_ROUTE_ORDER = [
  'weekly-reflection',
  'external-search-strong',
  'action-proposals',
  'writing',
  'local-query',
  'external-search-weak',
  'emotional-support',
  'advice',
  'recall',
  'capture',
] as const;

export type AIRouteId = (typeof AI_ROUTE_ORDER)[number];

const isRecallQuestion = (text: string): boolean =>
  RECALL_QUESTION_PATTERN_1.test(text)
  || RECALL_QUESTION_PATTERN_2.test(text)
  || RECALL_QUESTION_PATTERN_3.test(text)
  || RECALL_QUESTION_PATTERN_4.test(text)
  || RECALL_QUESTION_PATTERN_5.test(text);

/** 周复盘路由门（H3 宾语守卫 + MT04 追问形态，语义与词表注释一致）。 */
export const isWeeklyReflectionRequest = (text: string): boolean => {
  if (EXPLICIT_REFLECTION_NOUN_PATTERN.test(text)) {
    return true;
  }
  if (BARE_REFLECTION_PATTERN.test(text)) {
    return !NON_REFLECTION_OBJECT_PATTERN.test(text);
  }
  if (!REFLECTION_REWRITE_PATTERN.test(text)) {
    return false;
  }
  return !WRITING_GENRE_NOUN_PATTERN.test(text);
};

/** 外搜路由门：cue 决定用强词表还是泛词表（M3 两段式）。 */
export const matchesExternalSearch = (text: string, cue: 'strong' | 'weak'): boolean =>
  cue === 'strong'
    ? STRONG_EXTERNAL_SEARCH_PATTERN.test(text)
    : WEAK_EXTERNAL_SEARCH_PATTERN.test(text);

/** 本地记录指称（外搜隐私确认判定）。 */
export const mentionsLocalRecords = (text: string): boolean =>
  MENTIONS_LOCAL_RECORDS_PATTERN.test(text);

/** 写作路由门（体裁词 + 任务名词守卫）。 */
export const isWritingRequest = (text: string): boolean =>
  WRITING_REQUEST_PATTERN.test(text) && !WRITING_TASK_NOUN_PATTERN.test(text);

/** 情绪倾诉路由门（记录动词守卫）。 */
export const isEmotionalSupportRequest = (text: string): boolean =>
  EMOTIONAL_SUPPORT_PATTERN.test(text) && !RECORD_INTENT_PATTERN.test(text);

/**
 * 建议路由门（2026-11-10 G1：名词守卫——「职业规划书」「数据分析实习」类任务/
 * 领域名词命中 ADVICE_NOUN_GUARD_PATTERN 时不进建议路由，防记录/写作请求被劫持）。
 */
export const isAdviceQuestion = (text: string): boolean =>
  ADVICE_INTENT_PATTERN.test(text) && !ADVICE_NOUN_GUARD_PATTERN.test(text);

/** 回忆路由门。 */
export { isRecallQuestion };
