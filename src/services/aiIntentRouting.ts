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
  FOLLOWUP_SHORT_PATTERN,
  FOLLOWUP_TIME_ANCHOR_PATTERN,
  FOLLOWUP_FUTURE_ANCHOR_PATTERN,
  FOLLOWUP_TOPIC_HINT_PATTERNS,
  FOLLOWUP_TOPIC_QUESTION_SUFFIX,
  FOLLOWUP_PRESENT_DAY_TOPICS,
  FOLLOWUP_TOPIC_LABELS,
  CONTINUATION_MAX_LENGTH,
  CONTINUATION_RECORD_OR_DOMAIN_GUARD_PATTERN,
  CONTINUATION_ADVICE_PATTERN,
  CONTINUATION_WRITING_PATTERN,
  CONTINUATION_EMOTIONAL_SUPPORT_PATTERN,
} from './aiChat/intentVocabulary';
import type { AITurnContext } from './aiChat/turnContext';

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
  'followup-inherit',
  'capture',
] as const;

export type AIRouteId = (typeof AI_ROUTE_ORDER)[number];

const isRecallQuestion = (text: string): boolean =>
  RECALL_QUESTION_PATTERN_1.test(text)
  || RECALL_QUESTION_PATTERN_2.test(text)
  || RECALL_QUESTION_PATTERN_3.test(text)
  || RECALL_QUESTION_PATTERN_4.test(text)
  || RECALL_QUESTION_PATTERN_5.test(text);

/**
 * 短追问识别（2026-11-17 2.1.41 修复 B）：短句 + 时间锚词才触发；
 * 泛指代（「它呢」「那个呢」）无时间锚，刻意不收。
 */
export const isShortFollowupQuestion = (text: string): boolean =>
  FOLLOWUP_SHORT_PATTERN.test(text.trim()) && FOLLOWUP_TIME_ANCHOR_PATTERN.test(text);

/** 从短追问中提取时间锚词（长词优先由词表交替顺序保证）。 */
export const extractFollowupTimeWord = (text: string): string | null =>
  FOLLOWUP_TIME_ANCHOR_PATTERN.exec(text)?.[0] ?? null;

/** 上一轮直答文本的主题继承：有序特征表首个命中；无命中返回 null。 */
export const inheritFollowupTopic = (
  lastAssistantText: string,
): string | null => {
  const normalized = lastAssistantText.trim();
  if (!normalized) {
    return null;
  }
  for (const [topic, pattern] of FOLLOWUP_TOPIC_HINT_PATTERNS) {
    if (pattern.test(normalized)) {
      return topic;
    }
  }
  return null;
};

/** 未来侧时间锚判定（当日型主题继承到未来词时无记录可答）。 */
export const isFutureFollowupAnchor = (timeWord: string): boolean =>
  FOLLOWUP_FUTURE_ANCHOR_PATTERN.test(timeWord);

/** 重写完整问句（时间锚词 + 主题后缀）；主题无后缀映射返回 null。 */
export const buildFollowupRewrittenQuery = (
  timeWord: string,
  topic: string,
): string | null => {
  const suffix = FOLLOWUP_TOPIC_QUESTION_SUFFIX[topic];
  return suffix ? `${timeWord}${suffix}` : null;
};

/** 诚实回答（未来词 × 当日型主题）：确定性话术，不进模型。 */
export const buildFollowupHonestAnswer = (timeWord: string, topic: string): string => {
  const label = FOLLOWUP_TOPIC_LABELS[topic] ?? '相关';
  return `${timeWord}还没有${label}记录。`;
};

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

export type ContinuableIntentRouteId = Extract<
  AIRouteId,
  'advice' | 'writing' | 'emotional-support'
>;

export const CONTINUABLE_INTENT_WHITELIST: ReadonlySet<AIRouteId> = new Set<AIRouteId>([
  'advice',
  'writing',
  'emotional-support',
]);

/**
 * 保守多轮意图续接判定（第 4 批 M5）：
 * 仅在 AI_ROUTE_ORDER 显式路由与 handleFollowupInherit 全部未命中后、进入 capture 兜底前调用。
 * 显式记录、任务、饮食、睡眠、习惯、饮水、反思、动作词或其它显式路由永远优先，绝不误劫持新记事。
 */
export const shouldContinuePreviousIntent = (
  text: string,
  turnContext?: AITurnContext | null,
): ContinuableIntentRouteId | null => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > CONTINUATION_MAX_LENGTH) {
    return null;
  }

  const lastIntent = turnContext?.lastIntent;
  if (!lastIntent || !CONTINUABLE_INTENT_WHITELIST.has(lastIntent)) {
    return null;
  }

  if (CONTINUATION_RECORD_OR_DOMAIN_GUARD_PATTERN.test(trimmed)) {
    return null;
  }

  if (
    isWeeklyReflectionRequest(trimmed)
    || matchesExternalSearch(trimmed, 'strong')
    || matchesExternalSearch(trimmed, 'weak')
    || isRecallQuestion(trimmed)
    || (lastIntent !== 'writing' && isWritingRequest(trimmed))
    || (lastIntent !== 'emotional-support' && isEmotionalSupportRequest(trimmed))
    || (lastIntent !== 'advice' && isAdviceQuestion(trimmed))
  ) {
    return null;
  }

  if (lastIntent === 'advice' && CONTINUATION_ADVICE_PATTERN.test(trimmed)) {
    return 'advice';
  }
  if (lastIntent === 'writing' && CONTINUATION_WRITING_PATTERN.test(trimmed)) {
    return 'writing';
  }
  if (
    lastIntent === 'emotional-support'
    && CONTINUATION_EMOTIONAL_SUPPORT_PATTERN.test(trimmed)
  ) {
    return 'emotional-support';
  }

  return null;
};
