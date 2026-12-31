import { createHash } from 'node:crypto';
import {
  buildLocalDate,
  formatLocalDateFromIso,
  formatLogicalDate,
  isValidCalendarDate,
} from '../../../src/utils/logicalDate';
import { stripMarkdownToPlainText } from '../../../src/utils/markdownPlainText';
import type { DBData } from '../../../src/types';
import type { MemoryConsolidationResult } from '../../../src/types/aiMemory';
import type {
  AgentMemoryRepository,
  MemoryItemWithProvenance,
  MemoryProvenanceInput,
} from '../../storage/agentMemoryRepository';
import { tokenizeForSearch } from '../../storage/zhSegmenter';
import {
  containsControlTagBreakout,
  containsSensitiveCredential,
  hasConcreteBehavioralAnchor,
  isBarnumOrVagueStatement,
  isSameBaseSlotItem,
  sanitizeUserUtteranceForMemory,
} from './memoryGuards';

export interface ConsolidateOfflineMemoriesInput {
  dbData: DBData;
  memoryRepo: AgentMemoryRepository;
  lookbackDays?: number;
  decayAfterDays?: number;
  nowIso?: string;
  /** 可选中止检查：在扫描/写入/衰减阶段检测备份恢复、切库、清空或退出，安全中止避免向失效库写入。 */
  shouldAbort?: () => boolean;
}

interface ProfileProposalCandidate {
  fieldKey: string;
  valueText: string;
}

interface ObservationCandidate {
  clusterKey: string;
  domain: string;
  slotTag?: string;
  title: string;
  content: string;
  tags: string[];
  importance: number;
  sourceType: 'journal' | 'weeklyReview' | 'chat';
  sourceId: string;
  sourceDate: string;
  sourceExcerpt: string;
  profileField?: ProfileProposalCandidate;
  isGeneric?: boolean;
  substantiveTokens?: string[];
}

interface CandidateCluster {
  clusterKey: string;
  domain: string;
  slotTag?: string;
  title: string;
  content: string;
  tags: Set<string>;
  importance: number;
  dates: Set<string>;
  provenances: Map<string, MemoryProvenanceInput>;
  profileField?: ProfileProposalCandidate;
  isGeneric: boolean;
  substantiveTokens: Set<string>;
}

const MS_PER_DAY = 86_400_000;
const MIN_EVIDENCE_DATES = 3;
export const DEFAULT_LOOKBACK_DAYS = 30;
export const DEFAULT_DECAY_AFTER_DAYS = 30;
export const MAX_CONSOLIDATION_DAYS = 3650;

let sharedConsolidationInFlight = false;

export const isMemoryConsolidationInFlight = (): boolean => sharedConsolidationInFlight;

export const tryAcquireMemoryConsolidationLock = (): boolean => {
  if (sharedConsolidationInFlight) {
    return false;
  }
  sharedConsolidationInFlight = true;
  return true;
};

export const releaseMemoryConsolidationLock = (): void => {
  sharedConsolidationInFlight = false;
};

export const runWithMemoryConsolidationLock = <T>(
  task: () => T,
): { acquired: true; value: T } | { acquired: false } => {
  if (!tryAcquireMemoryConsolidationLock()) {
    return { acquired: false };
  }
  try {
    return { acquired: true, value: task() };
  } finally {
    releaseMemoryConsolidationLock();
  }
};

const ISO_DATE_PREFIX_REGEX = /^(\d{4}-\d{2}-\d{2})/;

const GENERIC_TIME_STOPWORDS = new Set([
  '每天',
  '每日',
  '每周',
  '每月',
  '早上',
  '早晨',
  '清晨',
  '上午',
  '中午',
  '午后',
  '下午',
  '傍晚',
  '晚上',
  '夜间',
  '夜里',
  '凌晨',
  '今天',
  '昨晚',
  '今晚',
  '昨天',
  '继续',
  '坚持',
  '开始',
  '依然',
  '还是',
  '顺利',
  '小时',
  '分钟',
  'min',
  '一次',
  '两次',
  '三次',
  '左右',
  '之前',
  '之后',
  '固定',
  '习惯',
  '最近',
  '目前',
]);

const pad2 = (value: number): string => String(value).padStart(2, '0');

const normalizeIsoDate = (raw?: string, dayStartHour?: number): string | null => {
  if (typeof raw !== 'string') {
    return null;
  }
  const formatted = formatLocalDateFromIso(raw, dayStartHour);
  if (formatted) {
    return formatted;
  }
  const match = raw.trim().match(ISO_DATE_PREFIX_REGEX);
  const candidate = match?.[1] ?? null;
  return candidate && isValidCalendarDate(candidate) ? candidate : null;
};

const normalizeClockTime = (
  rawTime: string,
  periodHint: string,
  mode: 'sleep' | 'wake',
): string | null => {
  const trimmed = rawTime.trim();
  const colonMatch = trimmed.match(/(\d{1,2})[:：](\d{2})/);
  let hour: number | null = null;
  let minute = 0;

  if (colonMatch) {
    hour = Number.parseInt(colonMatch[1]!, 10);
    minute = Number.parseInt(colonMatch[2]!, 10);
  } else {
    const cnMatch = trimmed.match(/(\d{1,2})\s*点(?:\s*(半|(\d{1,2})\s*分?))?/u);
    if (cnMatch) {
      hour = Number.parseInt(cnMatch[1]!, 10);
      if (cnMatch[2] === '半') {
        minute = 30;
      } else if (cnMatch[3]) {
        minute = Number.parseInt(cnMatch[3], 10);
      }
    }
  }

  if (hour === null || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    return null;
  }
  if (minute < 0 || minute > 59) {
    return null;
  }

  if (mode === 'sleep') {
    if (/(?:凌晨|半夜)/u.test(periodHint)) {
      if (hour === 12) hour = 0;
    } else if (hour === 12 && /(?:晚上|夜间|夜里|睡前)/u.test(periodHint)) {
      hour = 0;
    } else if (hour >= 7 && hour <= 11 && (!colonMatch || /(?:晚上|夜间|夜里|睡前)/u.test(periodHint))) {
      hour += 12;
    }
  } else if (hour === 12 && /(?:凌晨|半夜)/u.test(periodHint)) {
    hour = 0;
  }

  if (hour < 0 || hour > 23) {
    return null;
  }

  return `${pad2(hour)}:${pad2(minute)}`;
};

const extractSubstantiveTokens = (text: string): string[] => {
  const tokens = tokenizeForSearch(text);
  const filtered: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (GENERIC_TIME_STOPWORDS.has(token)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      filtered.push(token);
    }
  }
  return filtered;
};

const inferDomainFromText = (text: string): string => {
  if (/(?:睡觉|入睡|起床|早起|失眠|睡眠|午休)/u.test(text)) return 'sleep';
  if (/(?:咖啡|美式|拿铁|喝茶|奶茶|饮水|喝水|饮食|控糖|戒糖|过敏|吃素|早餐|晚餐)/u.test(text)) {
    return 'diet';
  }
  if (/(?:跑步|慢跑|游泳|骑行|健身|拉伸|瑜伽|操场|健身房)/u.test(text)) return 'fitness';
  if (/(?:高数|考研|考公|雅思|托福|六级|四级|图书馆|自习室|论文|毕设|刷题|学习|复习)/iu.test(text)) {
    return 'study';
  }
  if (/(?:项目|代码|编程|周报|实验|面试|复盘|工作)/u.test(text)) return 'work';
  return 'lifestyle';
};

const THIRD_PERSON_CLAUSE_PATTERN =
  /(?:(?:我|本人)(?:的)?(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户)|(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户)|(?:他|她|它)(?:们)?)/u;

const FIRST_PERSON_SELF_PATTERN =
  /(?:我|本人)(?![的]?(?:好?朋友|室友|舍友|同学|同事|家人|爸妈|父母|父亲|母亲|爸爸|妈妈|哥哥?|姐姐?|弟弟?|妹妹?|伴侣|对象|老公|老婆|男友|女友|猫咪?|小?猫|狗狗?|小?狗|宠物|宝宝|孩子|儿子|女儿|老板|老师|客户))/u;

const NAP_OR_DAYTIME_SLEEP_PATTERN =
  /(?:午睡|午休|小睡|打盹|打个盹|午觉|打瞌睡|补觉|中午|午间|午后|下午|白天)/u;

const isThirdPersonObservation = (
  clause: string,
  matchIndex: number,
  inheritedThirdPersonLead: boolean,
): boolean => {
  const prefix = clause.slice(Math.max(0, matchIndex - 18), matchIndex);
  const thirdMatches = [...prefix.matchAll(new RegExp(THIRD_PERSON_CLAUSE_PATTERN.source, 'gu'))];
  if (thirdMatches.length > 0) {
    const lastThird = thirdMatches[thirdMatches.length - 1]!;
    const afterLast = prefix.slice((lastThird.index ?? 0) + lastThird[0].length);
    if (!/(?:不过|但是|但|而|说|叫|告诉|问)\s*(?:我|本人)/u.test(afterLast)) {
      return true;
    }
  }
  if (inheritedThirdPersonLead && !FIRST_PERSON_SELF_PATTERN.test(prefix)) {
    return true;
  }
  return false;
};

const extractStructuredObservationsFromClause = (
  clause: string,
  sourceType: 'journal' | 'weeklyReview' | 'chat',
  sourceId: string,
  sourceDate: string,
  inheritedThirdPersonLead = false,
): ObservationCandidate[] => {
  const observations: ObservationCandidate[] = [];

  // 1. 稳定入睡作息（跳过午睡/午休/下午睡觉与他称主语）
  const sleepMatch = clause.match(
    /(晚上|夜间|夜里|凌晨|半夜|中午|午间|午后|下午|白天)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:睡觉|入睡|上床|熄灯|就寝|睡(?!觉|了|眠|得|过|\d))/u,
  );
  if (
    sleepMatch?.[2]
    && !NAP_OR_DAYTIME_SLEEP_PATTERN.test(clause)
    && !/(?:中午|午间|午后|下午|白天)/u.test(sleepMatch[1] ?? '')
    && !isThirdPersonObservation(clause, sleepMatch.index ?? 0, inheritedThirdPersonLead)
    && !/(?:没|没有|不|不再|不想|不打算|别)\s*$/u.test(
      clause.slice(Math.max(0, (sleepMatch.index ?? 0) - 6), sleepMatch.index ?? 0),
    )
  ) {
    const time = normalizeClockTime(sleepMatch[2], sleepMatch[1] ?? '', 'sleep');
    if (time) {
      observations.push({
        clusterKey: `sleep_target:${time}`,
        domain: 'sleep',
        slotTag: 'slot:sleep_target',
        title: '稳定入睡作息',
        content: `规律于 ${time} 左右入睡`,
        tags: ['slot:sleep_target', '睡眠', '作息', time],
        importance: 7,
        sourceType,
        sourceId,
        sourceDate,
        sourceExcerpt: stripMarkdownToPlainText(clause).slice(0, 120) || clause.slice(0, 120),
        profileField: {
          fieldKey: 'sleep_target',
          valueText: time,
        },
      });
    }
  }

  const cleanClause = stripMarkdownToPlainText(clause) || clause;
  const excerpt = cleanClause.slice(0, 120);

  // 2. 稳定起床作息（跳过午睡/下午醒来与他称主语）
  const wakeMatch = clause.match(
    /(早上|早晨|清晨|上午|中午|午后|下午)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:起床|早起|醒来)/u,
  );
  if (
    wakeMatch?.[2]
    && !NAP_OR_DAYTIME_SLEEP_PATTERN.test(clause)
    && !/(?:中午|午后|下午)/u.test(wakeMatch[1] ?? '')
    && !isThirdPersonObservation(clause, wakeMatch.index ?? 0, inheritedThirdPersonLead)
    && !/(?:没|没有|不|不再|不想|不打算|不用)\s*$/u.test(
      clause.slice(Math.max(0, (wakeMatch.index ?? 0) - 6), wakeMatch.index ?? 0),
    )
  ) {
    const time = normalizeClockTime(wakeMatch[2], wakeMatch[1] ?? '', 'wake');
    if (time) {
      observations.push({
        clusterKey: `wake_target:${time}`,
        domain: 'sleep',
        slotTag: 'slot:wake_target',
        title: '稳定起床作息',
        content: `规律于 ${time} 左右起床`,
        tags: ['slot:wake_target', '睡眠', '起床', time],
        importance: 7,
        sourceType,
        sourceId,
        sourceDate,
        sourceExcerpt: excerpt,
        profileField: {
          fieldKey: 'wake_target',
          valueText: time,
        },
      });
    }
  }

  // 3. 咖啡因 / 饮品规律
  const drinkMatch = clause.match(/(?:咖啡|美式|拿铁|摩卡|咖啡因|绿茶|乌龙茶|奶茶)/u);
  if (drinkMatch && !isThirdPersonObservation(clause, drinkMatch.index ?? 0, inheritedThirdPersonLead)) {
    let normalizedDrink = '';
    if (/(?:戒掉?咖啡|不喝咖啡|不再喝咖啡)/u.test(clause)) {
      normalizedDrink = '戒咖啡';
    } else if (/(\d{1,2}(?:[:：]\d{2}|点))\s*后[^，,。！？\n]{0,24}(?:不喝|避免|戒)[^，,。！？\n]{0,24}(?:咖啡|茶|咖啡因)/u.test(clause)) {
      const m = clause.match(/(\d{1,2}(?:[:：]\d{2}|点))/u);
      normalizedDrink = `${m?.[1] ?? '下午'}后不喝咖啡因饮品`;
    } else if (/无糖美式|黑咖啡|冰美式|美式咖啡|美式/u.test(clause)) {
      normalizedDrink = '偏好美式/黑咖啡';
    } else if (/拿铁/u.test(clause)) {
      normalizedDrink = '偏好拿铁咖啡';
    } else if (/绿茶|乌龙茶/u.test(clause)) {
      normalizedDrink = '偏好无糖茶饮';
    }

    if (normalizedDrink) {
      observations.push({
        clusterKey: `caffeine:${normalizedDrink}`,
        domain: 'diet',
        slotTag: 'slot:caffeine_habit',
        title: '咖啡因与饮品规律',
        content: `多日记录显示饮品习惯：${normalizedDrink}`,
        tags: ['slot:caffeine_habit', '饮食', '咖啡因'],
        importance: 7,
        sourceType,
        sourceId,
        sourceDate,
        sourceExcerpt: excerpt,
        profileField: {
          fieldKey: 'caffeine_habit',
          valueText: normalizedDrink,
        },
      });
    }
  }

  // 4. 持续学习/备考/项目焦点
  const focusMatch = clause.match(
    /(?:准备|备考|冲刺|复习|刷|主攻|推进|开发|撰写|整理|学)\s*([^\n，。,！？!?]{0,16}?(?:考研|考公|四级|六级|雅思|托福|GRE|GMAT|高数|线代|毕业论文|毕设|开题报告|论文|算法题|项目))/iu,
  );
  if (
    focusMatch?.[1]
    && !isThirdPersonObservation(clause, focusMatch.index ?? 0, inheritedThirdPersonLead)
  ) {
    const rawTarget = focusMatch[1]
      .replace(/^(?:一下|一轮|二轮|第[一二三四五六七八九十\d]+轮|真题|错题)/u, '')
      .trim();
    const target = rawTarget.length >= 2 ? rawTarget : focusMatch[1].trim();
    const domain = /(?:项目|开发)/u.test(target) ? 'work' : 'study';
    observations.push({
      clusterKey: `focus:${target.toLowerCase()}`,
      domain,
      slotTag: 'slot:current_focus',
      title: `持续推进「${target}」`,
      content: `多日日志显示近期持续推进：${target}`,
      tags: ['slot:current_focus', domain, target],
      importance: 8,
      sourceType,
      sourceId,
      sourceDate,
      sourceExcerpt: excerpt,
      profileField: {
        fieldKey: 'current_focus',
        valueText: target,
      },
    });
  }

  // 5. 长期饮食禁忌或运动习惯（排除否定词如“没忌口/不过敏”与他称主语）
  const dietTabooMatch = clause.match(
    /(?:平时|一直|向来|从)?(?:绝不|绝对不|从来不|不吃|忌口|过敏)[^\n，。,！？!?]{0,6}?([^\n，。,！？!?]{2,18})/u,
  );
  if (
    dietTabooMatch?.[1]
    && !/(?:咖啡|美式|拿铁|绿茶|乌龙茶|奶茶)/u.test(clause)
    && !isThirdPersonObservation(clause, dietTabooMatch.index ?? 0, inheritedThirdPersonLead)
    && !/(?:没|没有|不|不再|并未|并无|无)\s*(?:忌口|过敏|不吃)/u.test(clause)
    && !/(?:没|没有|不|不再|并未|并无|不是)\s*$/u.test(
      clause.slice(Math.max(0, (dietTabooMatch.index ?? 0) - 4), dietTabooMatch.index ?? 0),
    )
  ) {
    const food = dietTabooMatch[1].replace(/(?:的|之类的|等)$/u, '').trim();
    if (food.length >= 2) {
      observations.push({
        clusterKey: `diet_taboo:${food}`,
        domain: 'diet',
        title: `饮食忌口：避开${food}`,
        content: `日常记录明确提到忌口/不吃：${food}`,
        tags: ['饮食', '忌口', food],
        importance: 8,
        sourceType,
        sourceId,
        sourceDate,
        sourceExcerpt: excerpt,
      });
    }
  }

  return observations;
};

const CONSOLIDATION_FORGET_DIRECTIVE_REGEX =
  /(?:忘掉|忘记|遗忘|删除|删掉|清除|抹掉|移除|别记|不要记|别再记|不要再记|不用记|取消[^，,。！？!?\n]{0,24}记忆|\bforget\b|\bdon'?t\s+remember\b)/iu;

const CONSOLIDATION_HYPOTHETICAL_OR_QUERY_PREFIX_REGEX =
  /^(?:如果|假如|要是|假设|万一|你觉得|你认为|你说|猜猜|帮我查|帮我看看|查一下|查询|检索|列出|看看|请问|为什么|怎么|如何|是不是|能不能|可不可以|what\s+if|how\s+do|why\s+does|can\s+you)/iu;

const splitSentencesPreservingQuestion = (
  input: string,
): Array<{ text: string; endsWithQuestion: boolean }> => {
  const results: Array<{ text: string; endsWithQuestion: boolean }> = [];
  const matcher = /[^。\n！？!?;；]+[。\n！？!?;；]*/gu;
  for (const match of input.matchAll(matcher)) {
    const raw = match[0] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const endsWithQuestion = /[？?]\s*$/u.test(trimmed);
    const body = trimmed.replace(/[。\n！？!?;；]+$/gu, '').trim();
    if (body.length >= 4) {
      results.push({ text: body, endsWithQuestion });
    }
  }
  return results;
};

const extractObservationsFromText = (
  rawText: string,
  sourceType: 'journal' | 'weeklyReview' | 'chat',
  sourceId: string,
  sourceDate: string,
): ObservationCandidate[] => {
  const sanitized = sanitizeUserUtteranceForMemory(rawText);
  if (!sanitized) {
    return [];
  }

  const sentences = splitSentencesPreservingQuestion(sanitized);

  const collected: ObservationCandidate[] = [];
  const seenKeysForSource = new Set<string>();

  for (const { text: sentence, endsWithQuestion } of sentences) {
    if (
      endsWithQuestion
      || CONSOLIDATION_FORGET_DIRECTIVE_REGEX.test(sentence)
      || CONSOLIDATION_HYPOTHETICAL_OR_QUERY_PREFIX_REGEX.test(sentence)
    ) {
      continue;
    }
    const clauses = sentence
      .split(/[，,]+/)
      .map((part) => part.trim())
      .filter((part) => part.length >= 2);
    let inheritedThirdPersonLead = false;

    for (const clause of clauses) {
      if (clause.length < 4) {
        if (
          THIRD_PERSON_CLAUSE_PATTERN.test(clause)
          && !FIRST_PERSON_SELF_PATTERN.test(clause)
        ) {
          inheritedThirdPersonLead = true;
        }
        continue;
      }
      if (isBarnumOrVagueStatement(clause) || containsSensitiveCredential(clause).matched) {
        continue;
      }

      const structured = extractStructuredObservationsFromClause(
        clause,
        sourceType,
        sourceId,
        sourceDate,
        inheritedThirdPersonLead,
      );

      if (structured.length > 0) {
        for (const obs of structured) {
          if (!seenKeysForSource.has(obs.clusterKey)) {
            seenKeysForSource.add(obs.clusterKey);
            collected.push(obs);
          }
        }
        inheritedThirdPersonLead = false;
        continue;
      }

      if (
        THIRD_PERSON_CLAUSE_PATTERN.test(clause)
        && /(?:说|讲|告诉|提到|吐槽|抱怨|问)\s*$/u.test(clause)
      ) {
        inheritedThirdPersonLead = true;
        continue;
      }
      inheritedThirdPersonLead = false;

      // 兜底：保留带明确行为锚点的通用规律句，通过实词重合度跨日期聚类
      // 跳过午睡/午休/下午睡、他称主语以及明确否定（没忌口/不过敏）子句，避免绕过结构化守卫污染记忆库。
      if (
        (NAP_OR_DAYTIME_SLEEP_PATTERN.test(clause) && /(?:睡|醒|起)/u.test(clause))
        || /(?:没|没有|不|不再|并未|并无|无)\s*(?:忌口|过敏|不吃)/u.test(clause)
        || isThirdPersonObservation(clause, clause.length, inheritedThirdPersonLead)
        || !hasConcreteBehavioralAnchor(clause)
      ) {
        continue;
      }

      const normalizedGeneric = clause
        .replace(/^(?:(?:我)?(?:每)?周[一二三四五六日天][早午晚]?|今天|昨晚|今晚|昨天|继续|又|还是|依然|按计划|顺利|终于|感觉)\s*/gu, '')
        .trim();
      if (!normalizedGeneric || isBarnumOrVagueStatement(normalizedGeneric)) {
        continue;
      }

      const tokens = extractSubstantiveTokens(normalizedGeneric);
      if (tokens.length === 0) {
        continue;
      }

      const domain = inferDomainFromText(normalizedGeneric);
      const clusterKey = `generic:${domain}:${tokens.slice(0, 6).join('_')}`;
      if (!seenKeysForSource.has(clusterKey)) {
        seenKeysForSource.add(clusterKey);
        const plainGeneric = stripMarkdownToPlainText(normalizedGeneric) || normalizedGeneric;
        collected.push({
          clusterKey,
          domain,
          title: plainGeneric.slice(0, 24),
          content: plainGeneric,
          tags: [domain, ...tokens.slice(0, 4)],
          importance: 7,
          sourceType,
          sourceId,
          sourceDate,
          sourceExcerpt: (stripMarkdownToPlainText(clause) || clause).slice(0, 120),
          isGeneric: true,
          substantiveTokens: tokens,
        });
      }
    }
  }

  return collected;
};

const computeTokenJaccard = (a: ReadonlySet<string>, b: readonly string[]): { jaccard: number; shared: number } => {
  if (a.size === 0 || b.length === 0) {
    return { jaccard: 0, shared: 0 };
  }
  let shared = 0;
  const bSet = new Set(b);
  for (const token of bSet) {
    if (a.has(token)) {
      shared += 1;
    }
  }
  const union = a.size + bSet.size - shared;
  return {
    jaccard: union > 0 ? shared / union : 0,
    shared,
  };
};

const addObservationToClusters = (
  clusters: CandidateCluster[],
  clusterByKey: Map<string, CandidateCluster>,
  obs: ObservationCandidate,
): void => {
  let target = clusterByKey.get(obs.clusterKey);

  if (!target && obs.isGeneric && obs.substantiveTokens && obs.substantiveTokens.length > 0) {
    let bestMatch: CandidateCluster | null = null;
    let bestScore = 0;

    for (const candidate of clusters) {
      if (!candidate.isGeneric || candidate.domain !== obs.domain) {
        continue;
      }
      const { jaccard, shared } = computeTokenJaccard(
        candidate.substantiveTokens,
        obs.substantiveTokens,
      );
      if (shared >= 2 && jaccard >= 0.5 && jaccard > bestScore) {
        bestScore = jaccard;
        bestMatch = candidate;
      }
    }

    if (bestMatch) {
      target = bestMatch;
    }
  }

  if (!target) {
    target = {
      clusterKey: obs.clusterKey,
      domain: obs.domain,
      slotTag: obs.slotTag,
      title: obs.title,
      content: obs.content,
      tags: new Set(obs.tags),
      importance: obs.importance,
      dates: new Set<string>(),
      provenances: new Map<string, MemoryProvenanceInput>(),
      profileField: obs.profileField,
      isGeneric: Boolean(obs.isGeneric),
      substantiveTokens: new Set(obs.substantiveTokens ?? []),
    };
    clusters.push(target);
    clusterByKey.set(obs.clusterKey, target);
  }

  target.dates.add(obs.sourceDate);
  for (const tag of obs.tags) {
    target.tags.add(tag);
  }
  if (obs.isGeneric && obs.content.length < target.content.length) {
    target.content = obs.content;
    target.title = obs.title;
  }
  const provKey = `${obs.sourceType}:${obs.sourceId}:${obs.sourceDate}`;
  if (!target.provenances.has(provKey)) {
    target.provenances.set(provKey, {
      sourceType: obs.sourceType,
      sourceId: obs.sourceId,
      sourceDate: obs.sourceDate,
      sourceExcerpt: obs.sourceExcerpt,
    });
  }
};

const analyzeSlotDuplicateOrSupersede = (
  existingItems: readonly MemoryItemWithProvenance[],
  cluster: CandidateCluster,
): { duplicate: boolean; protectedByPrivacy: boolean; supersedeIds: string[] } => {
  const clusterTokens = extractSubstantiveTokens(`${cluster.title} ${cluster.content}`);
  const supersedeIds: string[] = [];

  const baseSlotKey = cluster.slotTag
    ? cluster.slotTag.replace(/^slot:/, '').split(':')[0] ?? ''
    : '';

  for (const existing of existingItems) {
    if (existing.status !== 'active' || existing.invalidAt !== null) {
      continue;
    }
    const matchesSameSlot = Boolean(
      cluster.slotTag
      && (
        existing.tags.includes(cluster.slotTag)
        || (baseSlotKey && isSameBaseSlotItem(existing, baseSlotKey, cluster.domain))
      ),
    );
    if (matchesSameSlot) {
      if (
        existing.privacyLevel === 'local_only'
        || existing.privacyLevel === 'excluded_from_ai'
      ) {
        // 严禁把仅本地/禁止AI访问的同槽位记忆降级、覆写为 standard 记忆或透出到画像提案
        return { duplicate: true, protectedByPrivacy: true, supersedeIds: [] };
      }
      if (
        cluster.profileField
        && existing.content.includes(cluster.profileField.valueText)
      ) {
        return { duplicate: true, protectedByPrivacy: false, supersedeIds: [] };
      }
      // 多重点目标并存，不让一个目标自动作废另一个不同目标。
      if (cluster.slotTag === 'slot:current_focus') {
        if (existing.domain === cluster.domain && existing.title === cluster.title) {
          return { duplicate: true, protectedByPrivacy: false, supersedeIds: [] };
        }
        continue;
      }
      // 保护用户手动置顶的记忆，禁止在自动整固中被作废替换。
      if (existing.pinned) {
        continue;
      }
      // 同一演化槽位（如 sleep_target 从 23:00 演变为 00:30）：仅归档旧 log_derived 记忆并允许写入新值
      if (existing.authority === 'log_derived') {
        supersedeIds.push(existing.id);
      }
      continue;
    }
    if (!cluster.slotTag && existing.domain === cluster.domain && existing.title === cluster.title) {
      return { duplicate: true, protectedByPrivacy: false, supersedeIds: [] };
    }
    if (existing.domain === cluster.domain) {
      const existingTokens = new Set(
        extractSubstantiveTokens(`${existing.title} ${existing.content}`),
      );
      const { jaccard, shared } = computeTokenJaccard(existingTokens, clusterTokens);
      if (shared >= 2 && jaccard >= 0.7) {
        return { duplicate: true, protectedByPrivacy: false, supersedeIds: [] };
      }
    }
  }

  return { duplicate: false, protectedByPrivacy: false, supersedeIds };
};

/**
 * 离线睡眠期记忆整固器：
 * 1. 扫描回溯窗口内的日记与周复盘；
 * 2. 拒绝巴纳姆空洞表达，仅将跨越 `>= 3` 个不同日期的事实/规律提升为 `semantic` 记忆（`authority: 'log_derived'`），
 *    保留业务时间 `validFrom: YYYY-MM-DDT00:00:00.000Z` 独立于入库时间 `createdAt: nowIso`；
 * 3. 画像更新通过 `proposeProfileRevision` 提交，尊重用户锁与拒绝冷却期；
 * 4. 艾宾浩斯遗忘曲线衰减归档（豁免 `pinned` 与高重要性记忆）。
 */
export const consolidateOfflineMemories = (
  input: ConsolidateOfflineMemoriesInput,
): MemoryConsolidationResult => {
  const rawNowIso = typeof input.nowIso === 'string' && input.nowIso.trim().length > 0
    ? input.nowIso.trim()
    : '';
  const parsedNowMs = rawNowIso ? Date.parse(rawNowIso) : Number.NaN;
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const nowIso = Number.isFinite(parsedNowMs) ? rawNowIso : new Date(nowMs).toISOString();
  const isAborted = () => Boolean(input.shouldAbort?.());
  const rawLookbackDays = typeof input.lookbackDays === 'number' && Number.isFinite(input.lookbackDays)
    ? Math.trunc(input.lookbackDays)
    : DEFAULT_LOOKBACK_DAYS;
  const rawDecayAfterDays = typeof input.decayAfterDays === 'number' && Number.isFinite(input.decayAfterDays)
    ? Math.trunc(input.decayAfterDays)
    : DEFAULT_DECAY_AFTER_DAYS;
  const lookbackDays = Math.min(MAX_CONSOLIDATION_DAYS, Math.max(1, rawLookbackDays));
  const decayAfterDays = Math.min(MAX_CONSOLIDATION_DAYS, Math.max(1, rawDecayAfterDays));

  const dayStartHour = input.dbData?.settings?.schedule?.dayStartHour;
  const nowDateStr = formatLocalDateFromIso(new Date(nowMs), dayStartHour);
  const cutoffDate = new Date(nowMs - lookbackDays * MS_PER_DAY);
  const cutoffDateStr = Number.isFinite(cutoffDate.getTime())
    ? formatLocalDateFromIso(cutoffDate, dayStartHour)
    : nowDateStr;

  let scannedJournals = 0;
  let scannedReviews = 0;
  let promotedSemantic = 0;
  let proposedProfileUpdates = 0;
  let archivedByDecay = 0;
  let skippedExcluded = 0;

  if (isAborted()) {
    return {
      scannedJournals: 0,
      scannedReviews: 0,
      extractedFacts: 0,
      promotedSemantic: 0,
      proposedProfileUpdates: 0,
      archivedByDecay: 0,
      skippedExcluded: 0,
      ranAt: nowIso,
    };
  }

  const clusters: CandidateCluster[] = [];
  const clusterByKey = new Map<string, CandidateCluster>();

  const safeStr = (value: unknown): string => (typeof value === 'string' ? value : '');
  const rawJournals =
    input.dbData?.journals && typeof input.dbData.journals === 'object' && !Array.isArray(input.dbData.journals)
      ? input.dbData.journals
      : {};
  const journalEntries = Object.entries(rawJournals).sort(([a], [b]) =>
    safeStr(a).localeCompare(safeStr(b)),
  );
  for (const [dateKey, journal] of journalEntries) {
    if (!journal || typeof journal !== 'object') continue;
    const dateStr = normalizeIsoDate(safeStr(journal.date) || safeStr(dateKey));
    if (!dateStr || dateStr < cutoffDateStr || dateStr > nowDateStr) {
      continue;
    }
    scannedJournals += 1;
    const observations = extractObservationsFromText(
      safeStr(journal.lifeLog),
      'journal',
      `journal:${dateStr}`,
      dateStr,
    );
    for (const obs of observations) {
      addObservationToClusters(clusters, clusterByKey, obs);
    }
  }

  const rawWeeklyReviews = Array.isArray(input.dbData?.weeklyReviews) ? input.dbData.weeklyReviews : [];
  const reviewEntries = [...rawWeeklyReviews].sort((a, b) =>
    (safeStr(a?.endDate) || safeStr(a?.startDate)).localeCompare(safeStr(b?.endDate) || safeStr(b?.startDate)),
  );
  for (const review of reviewEntries) {
    if (!review || typeof review !== 'object' || review.deletedAt) {
      continue;
    }
    const startDate = normalizeIsoDate(safeStr(review.startDate));
    const endDate = normalizeIsoDate(safeStr(review.endDate)) ?? startDate;
    if (!endDate || endDate < cutoffDateStr || (startDate && startDate > nowDateStr)) {
      continue;
    }
    scannedReviews += 1;
    const combinedText = [safeStr(review.content), safeStr(review.nextWeekPlan)]
      .filter((part) => part.trim().length > 0)
      .join('\n');
    const reviewId = safeStr(review.id).trim() || endDate;
    const observations = extractObservationsFromText(
      combinedText,
      'weeklyReview',
      `weeklyReview:${reviewId}`,
      endDate,
    );
    for (const obs of observations) {
      addObservationToClusters(clusters, clusterByKey, obs);
    }
  }

  // 补充扫描已结束的常规用户聊天消息（排除已删除/无痕会话、contextClearedAt 之前及疑似凭证语句），避免仅在聊天提及的跨日习惯遗漏
  const rawSessions = Array.isArray(input.dbData?.aiChatSessions) ? input.dbData.aiChatSessions : [];
  const deletedSessionIds = new Set<string>(
    rawSessions
      .filter((sess) =>
        sess
        && typeof sess.id === 'string'
        && (
          Boolean((sess as unknown as { deletedAt?: unknown })?.deletedAt)
          || Boolean(sess.archivedAt)
          || (sess as unknown as { incognito?: unknown })?.incognito === true
        ),
      )
      .map((sess) => sess.id),
  );
  const contextClearedAtBySessionId = new Map<string, string>();
  for (const sess of rawSessions) {
    if (
      sess
      && typeof sess.id === 'string'
      && typeof sess.contextClearedAt === 'string'
      && sess.contextClearedAt.trim().length > 0
    ) {
      contextClearedAtBySessionId.set(sess.id, sess.contextClearedAt.trim());
    }
  }
  const rawMessages = Array.isArray(input.dbData?.aiChatMessages) ? input.dbData.aiChatMessages : [];
  const chatEntries = [...rawMessages].sort((a, b) =>
    safeStr(a?.createdAt).localeCompare(safeStr(b?.createdAt)),
  );
  for (const msg of chatEntries) {
    if (!msg || typeof msg !== 'object') {
      continue;
    }
    const legacyDeleted = Boolean((msg as unknown as { deletedAt?: unknown })?.deletedAt);
    const sessionClearedAt = typeof msg.sessionId === 'string'
      ? contextClearedAtBySessionId.get(msg.sessionId)
      : undefined;
    const isBeforeContextClear = (() => {
      if (!sessionClearedAt || typeof msg.createdAt !== 'string') {
        return false;
      }
      const msgMs = Date.parse(msg.createdAt);
      const clearedMs = Date.parse(sessionClearedAt);
      if (Number.isFinite(msgMs) && Number.isFinite(clearedMs)) {
        return msgMs <= clearedMs;
      }
      return msg.createdAt <= sessionClearedAt;
    })();
    if (
      legacyDeleted
      || Boolean(msg.clearedAt)
      || isBeforeContextClear
      || msg.contextExcluded === true
      || (typeof msg.sessionId === 'string' && (msg.sessionId.startsWith('incognito:') || deletedSessionIds.has(msg.sessionId)))
      || msg.role !== 'user'
      || msg.status !== 'complete'
    ) {
      continue;
    }
    const msgDate = normalizeIsoDate(safeStr(msg.createdAt), dayStartHour);
    if (!msgDate || msgDate < cutoffDateStr || msgDate > nowDateStr) {
      continue;
    }
    const rawText =
      typeof msg.text === 'string' && msg.text.trim().length > 0
        ? msg.text
        : typeof (msg as unknown as { content?: unknown }).content === 'string'
          ? (msg as unknown as { content: string }).content
          : '';
    if (!rawText.trim()) {
      continue;
    }
    const msgId = safeStr(msg.id).trim() || msgDate;
    const observations = extractObservationsFromText(
      rawText,
      'chat',
      `chat:${msgId}`,
      msgDate,
    );
    for (const obs of observations) {
      addObservationToClusters(clusters, clusterByKey, obs);
    }
  }

  const extractedFacts = clusters.length;
  if (isAborted()) {
    return {
      scannedJournals,
      scannedReviews,
      extractedFacts,
      promotedSemantic,
      proposedProfileUpdates,
      archivedByDecay,
      skippedExcluded,
      ranAt: nowIso,
    };
  }
  // AI-025：去掉 memoryTypes: ['semantic'] 限制，覆盖 procedural 槽位与全部 local_only/excluded_from_ai 保护项。
  const existingMap = new Map<string, MemoryItemWithProvenance>();
  const mergeSearchPool = (items: readonly MemoryItemWithProvenance[]): void => {
    for (const item of items) {
      existingMap.set(item.id, item);
    }
  };
  for (const memoryType of ['semantic', 'procedural', 'episodic'] as const) {
    mergeSearchPool(
      input.memoryRepo.searchMemories({
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: true,
        includeLocalOnly: true,
        memoryTypes: [memoryType],
        touchLastAccessed: false,
        limit: 200,
        nowIso,
      }),
    );
  }
  const qualifyingClusters = clusters
    .filter((cluster) => cluster.dates.size >= MIN_EVIDENCE_DATES)
    .sort((left, right) => {
      const leftSorted = [...left.dates].sort();
      const rightSorted = [...right.dates].sort();
      const leftLast = leftSorted[leftSorted.length - 1] ?? '';
      const rightLast = rightSorted[rightSorted.length - 1] ?? '';
      if (leftLast !== rightLast) {
        return leftLast.localeCompare(rightLast);
      }
      if (leftSorted.length !== rightSorted.length) {
        return leftSorted.length - rightSorted.length;
      }
      return left.clusterKey.localeCompare(right.clusterKey);
    });

  const queriedDomains = new Set<string>();
  const queriedSlotTags = new Set<string>();
  for (const cluster of qualifyingClusters) {
    if (!queriedDomains.has(cluster.domain)) {
      queriedDomains.add(cluster.domain);
      mergeSearchPool(
        input.memoryRepo.searchMemories({
          domains: [cluster.domain],
          includeArchived: false,
          includeInvalidated: false,
          includeExcluded: true,
          includeLocalOnly: true,
          touchLastAccessed: false,
          limit: 200,
          nowIso,
        }),
      );
    }
    if (cluster.slotTag && !queriedSlotTags.has(cluster.slotTag)) {
      queriedSlotTags.add(cluster.slotTag);
      mergeSearchPool(
        input.memoryRepo.searchMemories({
          query: cluster.slotTag,
          includeArchived: false,
          includeInvalidated: false,
          includeExcluded: true,
          includeLocalOnly: true,
          touchLastAccessed: false,
          limit: 200,
          nowIso,
        }),
      );
    }
  }
  const existingSemantic = [...existingMap.values()];

  // AI-091 / LM-035 / LM-109(Q3)：筛选全部 forget / hard_delete 审计记录（含已脱敏记录），
  // 通过单向加盐哈希（新记录）与历史明文（旧记录）双重匹配阻止遗忘记忆复活。
  interface ForgottenSuppressionEntry {
    forgetDate: string;
    domain: string;
    title: string;
    content: string;
    tags: string[];
    salt?: string;
    suppressionHashes?: {
      domainTitle?: string;
      content?: string;
      slotValueHashes?: string[];
    };
  }
  const forgottenSuppressed: ForgottenSuppressionEntry[] = [];
  let auditReadFailed = false;
  if (typeof input.memoryRepo.listAuditLogs === 'function') {
    // 额外预留 2 天缓冲，抵消 cutoffDateStr 按本地零点/换日点截断与审计时间戳之间的跨日窗口差。
    const suppressionCutoffMs = nowMs - (Math.max(lookbackDays, DEFAULT_LOOKBACK_DAYS) + 2) * MS_PER_DAY;
    const suppressionCutoffIso = new Date(suppressionCutoffMs).toISOString();
    let recentAudits: ReturnType<AgentMemoryRepository['listAuditLogs']> = [];
    try {
      recentAudits = input.memoryRepo.listAuditLogs({
        targetTable: 'memory_items',
        action: ['forget', 'hard_delete', 'restore'],
        sinceIso: suppressionCutoffIso,
        limit: 5000,
        excludeRedactedHistory: false,
      });
    } catch (error) {
      console.error('[MemoryConsolidator] Failed to read forget audit logs, skipping promotions for safety:', error);
      auditReadFailed = true;
    }

    const latestRestoreByTargetId = new Map<string, { id: number; ms: number }>();
    for (const entry of recentAudits) {
      if (entry.action !== 'restore' || typeof entry.targetId !== 'string' || !entry.targetId) {
        continue;
      }
      const ms = Date.parse(entry.createdAt);
      const prev = latestRestoreByTargetId.get(entry.targetId);
      const isNewer = !prev
        || (Number.isFinite(ms) && Number.isFinite(prev.ms)
          ? ms > prev.ms || (ms === prev.ms && entry.id > prev.id)
          : entry.id > prev.id);
      if (isNewer) {
        latestRestoreByTargetId.set(entry.targetId, { id: entry.id, ms });
      }
    }

    for (const entry of recentAudits) {
      if (entry.action !== 'forget' && entry.action !== 'hard_delete') continue;
      const entryMs = Date.parse(entry.createdAt);
      if (Number.isFinite(entryMs) && entryMs < suppressionCutoffMs) continue;
      const restore = typeof entry.targetId === 'string'
        ? latestRestoreByTargetId.get(entry.targetId)
        : undefined;
      if (restore) {
        const restoredAfterForget =
          Number.isFinite(restore.ms) && Number.isFinite(entryMs)
            ? restore.ms > entryMs || (restore.ms === entryMs && restore.id > entry.id)
            : restore.id > entry.id;
        if (restoredAfterForget) {
          continue;
        }
      }
      const forgetDate = normalizeIsoDate(entry.createdAt, dayStartHour) ?? entry.createdAt.slice(0, 10);
      let pushedRedacted = false;
      if (entry.afterJson) {
        try {
          const after = JSON.parse(entry.afterJson) as Partial<{
            redacted: boolean;
            salt: string;
            suppressionHashes: {
              domainTitle?: string;
              content?: string;
              slotValueHashes?: string[];
            };
          }>;
          if (after.redacted === true && typeof after.salt === 'string' && after.suppressionHashes) {
            forgottenSuppressed.push({
              forgetDate,
              domain: '',
              title: '',
              content: '',
              tags: [],
              salt: after.salt,
              suppressionHashes: after.suppressionHashes,
            });
            pushedRedacted = true;
          }
        } catch {
          // 忽略损坏的脱敏审计 JSON
        }
      }
      if (pushedRedacted || !entry.beforeJson) continue;
      try {
        const before = JSON.parse(entry.beforeJson) as Partial<{
          authority: string;
          domain: string;
          title: string;
          content: string;
          tags: string[];
        }>;
        forgottenSuppressed.push({
          forgetDate,
          domain: typeof before.domain === 'string' ? before.domain : '',
          title: typeof before.title === 'string' ? before.title : '',
          content: typeof before.content === 'string' ? before.content : '',
          tags: Array.isArray(before.tags) ? before.tags.filter((t): t is string => typeof t === 'string') : [],
        });
      } catch {
        // 忽略损坏的历史审计 JSON
      }
    }
  }

  const isSuppressedByRecentForget = (cluster: CandidateCluster, lastConfirmedDate: string): boolean => {
    for (const item of forgottenSuppressed) {
      if (lastConfirmedDate > item.forgetDate) {
        continue;
      }
      if (item.salt && item.suppressionHashes) {
        const hashValue = (raw: string): string =>
          createHash('sha256').update(`${item.salt}:${raw}`, 'utf8').digest('hex');
        if (
          item.suppressionHashes.domainTitle
          && hashValue(`dt:${cluster.domain}\u0000${cluster.title}`) === item.suppressionHashes.domainTitle
        ) {
          return true;
        }
        if (
          item.suppressionHashes.content
          && hashValue(`c:${cluster.content.trim()}`) === item.suppressionHashes.content
        ) {
          return true;
        }
        if (
          cluster.slotTag
          && Array.isArray(item.suppressionHashes.slotValueHashes)
        ) {
          const candidatesToCheck: string[] = [];
          if (cluster.profileField?.valueText) {
            candidatesToCheck.push(cluster.profileField.valueText);
          }
          if (cluster.slotTag === 'slot:caffeine_habit') {
            candidatesToCheck.push('咖啡因');
          }
          if (
            candidatesToCheck.some((cand) =>
              item.suppressionHashes!.slotValueHashes!.includes(
                hashValue(`sv:${cluster.slotTag}\u0000${cand}`),
              ),
            )
          ) {
            return true;
          }
        }
        continue;
      }
      if (
        cluster.slotTag
        && item.tags.includes(cluster.slotTag)
        && (
          (cluster.profileField
            && (
              item.content.includes(cluster.profileField.valueText)
              || item.tags.includes(cluster.profileField.valueText)
            ))
          || (cluster.slotTag === 'slot:caffeine_habit' && item.tags.includes('咖啡因'))
        )
      ) {
        return true;
      }
      if (item.domain === cluster.domain && item.title === cluster.title) {
        return true;
      }
      if (item.content && item.content.trim() === cluster.content.trim()) {
        return true;
      }
    }
    return false;
  };

  const runAtomic = <T>(fn: () => T): T =>
    typeof input.memoryRepo.runInTransaction === 'function'
      ? input.memoryRepo.runInTransaction(fn)
      : fn();

  if (!auditReadFailed) {
    for (const cluster of qualifyingClusters) {
      if (isAborted()) {
        break;
      }
      if (
        isBarnumOrVagueStatement(cluster.content)
        || isBarnumOrVagueStatement(cluster.title)
        || containsSensitiveCredential(cluster.content).matched
        || containsSensitiveCredential(cluster.title).matched
        || containsControlTagBreakout(cluster.content)
        || containsControlTagBreakout(cluster.title)
      ) {
        continue;
      }

      const sortedDates = [...cluster.dates].sort();
      const lastConfirmedDate = sortedDates[sortedDates.length - 1]!;
      if (isSuppressedByRecentForget(cluster, lastConfirmedDate)) {
        continue;
      }
      const validFrom = sortedDates[0]!;
      const [lcYear, lcMonth, lcDay] = lastConfirmedDate.split('-').map(Number);
      const lastConfirmedAt = buildLocalDate(lcYear!, lcMonth! - 1, lcDay!, 12, 0, 0, 0).toISOString();
      const confidence = Math.min(0.95, 0.65 + sortedDates.length * 0.06);
      const provenances = [...cluster.provenances.values()];

      try {
        const outcome = runAtomic(() => {
          let clusterPromoted = 0;
          let clusterProposed = 0;
          let clusterSkippedExcluded = 0;
          let createdItem: MemoryItemWithProvenance | null = null;
          let supersededIds: string[] = [];

          const existingFieldForGuard = cluster.profileField
            ? input.memoryRepo.getProfileField(cluster.profileField.fieldKey)
            : null;
          if (
            existingFieldForGuard?.privacyLevel === 'excluded_from_ai'
            || existingFieldForGuard?.privacyLevel === 'local_only'
          ) {
            return {
              clusterPromoted,
              clusterProposed,
              clusterSkippedExcluded: 1,
              createdItem,
              supersededIds,
            };
          }

          const dupCheck = analyzeSlotDuplicateOrSupersede(existingSemantic, cluster);
          if (dupCheck.protectedByPrivacy) {
            return {
              clusterPromoted,
              clusterProposed,
              clusterSkippedExcluded: 1,
              createdItem,
              supersededIds,
            };
          }
          if (!dupCheck.duplicate) {
            const created = input.memoryRepo.addMemoryItem({
              memoryType: 'semantic',
              domain: cluster.domain,
              title: cluster.title,
              content: cluster.content,
              tags: [...cluster.tags],
              validFrom,
              createdAt: nowIso,
              lastConfirmedAt,
              importance: cluster.importance,
              confidence,
              evidenceCount: sortedDates.length,
              authority: 'log_derived',
              privacyLevel: 'standard',
              provenance: provenances.map((prov) => ({
                ...prov,
                createdAt: nowIso,
              })),
              actor: 'ai',
              reason: `Consolidated from ${sortedDates.length} distinct dates`,
            });
            for (const oldId of dupCheck.supersedeIds) {
              input.memoryRepo.invalidateMemoryItem(oldId, {
                supersededBy: created.id,
                invalidAt: nowIso,
                actor: 'ai',
                reason: 'Superseded by newer routine observation',
              });
            }
            createdItem = created;
            supersededIds = [...dupCheck.supersedeIds];
            clusterPromoted = 1;
          }

          if (
            cluster.profileField
            && !containsSensitiveCredential(cluster.profileField.valueText).matched
            && !containsControlTagBreakout(cluster.profileField.valueText)
          ) {
            const { fieldKey, valueText } = cluster.profileField;
            if (!isBarnumOrVagueStatement(valueText)) {
              const existingField = input.memoryRepo.getProfileField(fieldKey);
              if (
                existingField?.privacyLevel === 'excluded_from_ai'
                || existingField?.privacyLevel === 'local_only'
              ) {
                clusterSkippedExcluded += 1;
              } else if (!existingField || existingField.valueText !== valueText) {
                const propResult = input.memoryRepo.proposeProfileRevision({
                  fieldKey,
                  currentValue: existingField?.valueText ?? null,
                  proposedValue: valueText,
                  rationale: `在 ${sortedDates.length} 个不同日期的日志/复盘中持续观察到（${sortedDates[0]} ~ ${sortedDates[sortedDates.length - 1]}）`,
                  evidenceRefs: provenances.map((prov) => ({
                    sourceType: prov.sourceType,
                    sourceId: prov.sourceId,
                    date: prov.sourceDate,
                    excerpt: prov.sourceExcerpt ?? undefined,
                  })),
                  confidence,
                  nowIso,
                });
                if (propResult.created) {
                  clusterProposed = 1;
                }
              }
            }
          }

          return {
            clusterPromoted,
            clusterProposed,
            clusterSkippedExcluded,
            createdItem,
            supersededIds,
          };
        });

        for (const oldId of outcome.supersededIds) {
          const removeIdx = existingSemantic.findIndex((item) => item.id === oldId);
          if (removeIdx >= 0) {
            existingSemantic.splice(removeIdx, 1);
          }
        }
        if (outcome.createdItem) {
          existingSemantic.push(outcome.createdItem);
        }
        promotedSemantic += outcome.clusterPromoted;
        proposedProfileUpdates += outcome.clusterProposed;
        skippedExcluded += outcome.clusterSkippedExcluded;
      } catch (error) {
        console.error('[MemoryConsolidator] Cluster transaction failed, skipping cluster:', error);
      }
    }
  }

  // 艾宾浩斯遗忘曲线衰减归档（严禁归档 pinned、高重要性或非标准隐私记忆）
  if (isAborted()) {
    return {
      scannedJournals,
      scannedReviews,
      extractedFacts,
      promotedSemantic,
      proposedProfileUpdates,
      archivedByDecay,
      skippedExcluded,
      ranAt: nowIso,
    };
  }
  let activeMemories: MemoryItemWithProvenance[] = [];
  try {
    activeMemories =
      typeof input.memoryRepo.listDecayCandidates === 'function'
        ? input.memoryRepo.listDecayCandidates(100)
        : input.memoryRepo.searchMemories({
            includeArchived: false,
            includeInvalidated: false,
            includeExcluded: false,
            includeLocalOnly: false,
            touchLastAccessed: false,
            limit: 100,
            nowIso,
          });
  } catch (error) {
    console.error('[MemoryConsolidator] Failed to list decay candidates:', error);
    activeMemories = [];
  }

  // 软承诺到期自动归档（防止默认 importance=6 豁免艾宾浩斯衰减而永久滞留）
  const archivedSoftCommitmentIds = new Set<string>();
  if (!isAborted()) {
    const dayStartHour = input.dbData?.settings?.schedule?.dayStartHour;
    const logicalToday = formatLogicalDate(nowIso, dayStartHour) || formatLogicalDate(undefined, dayStartHour);
    try {
      const activeCommitments = input.memoryRepo.searchMemories({
        domains: ['soft_commitment'],
        includeArchived: false,
        includeInvalidated: false,
        includeExcluded: true,
        includeLocalOnly: true,
        includeExpired: true,
        touchLastAccessed: false,
        limit: 100,
        nowIso,
        dayStartHour,
      });
      for (const item of activeCommitments) {
        if (isAborted()) {
          break;
        }
        if (item.status !== 'active' || item.invalidAt !== null || !item.validTo) {
          continue;
        }
        const trimmedValidTo = item.validTo.trim();
        if (!trimmedValidTo) {
          continue;
        }
        const isExpired = /^\d{4}-\d{2}-\d{2}$/.test(trimmedValidTo)
          ? logicalToday > trimmedValidTo
          : (() => {
              const endMs = Date.parse(trimmedValidTo);
              return Number.isFinite(endMs) && endMs < nowMs;
            })();
        if (isExpired) {
          const archived = input.memoryRepo.updateMemoryItem(item.id, {
            status: 'archived',
            actor: 'ai',
            reason: 'Soft commitment validTo expired archival',
            nowIso,
          });
          if (archived) {
            archivedSoftCommitmentIds.add(item.id);
            archivedByDecay += 1;
          }
        }
      }
    } catch (error) {
      console.error('[MemoryConsolidator] Failed to archive expired soft commitments:', error);
    }
  }

  for (const item of activeMemories) {
    if (isAborted()) {
      break;
    }
    if (archivedSoftCommitmentIds.has(item.id)) {
      continue;
    }
    if (item.status !== 'active' || item.invalidAt !== null) {
      continue;
    }
    if (item.privacyLevel !== 'standard') {
      continue;
    }
    if (item.pinned || item.importance >= 6) {
      continue;
    }

    const refIso = item.lastAccessedAt ?? item.lastConfirmedAt ?? item.createdAt;
    const refMs = Date.parse(refIso);
    if (!Number.isFinite(refMs)) {
      continue;
    }

    const ageDays = (nowMs - refMs) / MS_PER_DAY;
    if (ageDays > decayAfterDays) {
      try {
        const archived = input.memoryRepo.updateMemoryItem(item.id, {
          status: 'archived',
          actor: 'ai',
          reason: 'Ebbinghaus decay archival',
          nowIso,
        });
        if (archived) {
          archivedByDecay += 1;
        }
      } catch (error) {
        console.error('[MemoryConsolidator] Failed to archive decayed memory item:', error);
      }
    }
  }

  return {
    scannedJournals,
    scannedReviews,
    extractedFacts,
    promotedSemantic,
    proposedProfileUpdates,
    archivedByDecay,
    skippedExcluded,
    ranAt: nowIso,
  };
};
