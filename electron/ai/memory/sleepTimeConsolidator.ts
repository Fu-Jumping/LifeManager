import { formatLocalDateFromIso } from '../../../src/utils/logicalDate';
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
  containsSensitiveCredential,
  hasConcreteBehavioralAnchor,
  isBarnumOrVagueStatement,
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
  return match?.[1] ?? null;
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

const extractStructuredObservationsFromClause = (
  clause: string,
  sourceType: 'journal' | 'weeklyReview' | 'chat',
  sourceId: string,
  sourceDate: string,
): ObservationCandidate[] => {
  const observations: ObservationCandidate[] = [];

  // 1. 稳定入睡作息
  const sleepMatch = clause.match(
    /(晚上|夜间|夜里|凌晨|半夜)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:睡觉|入睡|上床|熄灯|就寝|睡(?!觉|了|眠|得|过|\d))/u,
  );
  if (sleepMatch?.[2]) {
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

  // 2. 稳定起床作息
  const wakeMatch = clause.match(
    /(早上|早晨|清晨|上午)?\s*(\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:\s*(?:半|\d{1,2}\s*分?))?)\s*(?:左右|前|之前|准时|准点)?\s*(?:起床|早起|醒来)/u,
  );
  if (wakeMatch?.[2]) {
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
  if (/(?:咖啡|美式|拿铁|摩卡|咖啡因|绿茶|乌龙茶|奶茶)/u.test(clause)) {
    let normalizedDrink = '';
    if (/(?:戒掉?咖啡|不喝咖啡|不再喝咖啡)/u.test(clause)) {
      normalizedDrink = '戒咖啡';
    } else if (/(\d{1,2}(?:[:：]\d{2}|点))\s*后.*(?:不喝|避免|戒).*(?:咖啡|茶|咖啡因)/u.test(clause)) {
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
  if (focusMatch?.[1]) {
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

  // 5. 长期饮食禁忌或运动习惯（适配聊天记录与日记口语）
  const dietTabooMatch = clause.match(
    /(?:平时|一直|向来|从)?(?:绝不|绝对不|从来不|不吃|忌口|过敏)[^\n，。,！？!?]{0,6}?([^\n，。,！？!?]{2,18})/u,
  );
  if (dietTabooMatch?.[1] && !/(?:咖啡|美式|拿铁|绿茶|乌龙茶|奶茶)/u.test(clause)) {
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

  const clauses = sanitized
    .split(/[。\n！？!?;；，,]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4);

  const collected: ObservationCandidate[] = [];
  const seenKeysForSource = new Set<string>();

  for (const clause of clauses) {
    if (isBarnumOrVagueStatement(clause) || containsSensitiveCredential(clause).matched) {
      continue;
    }

    const structured = extractStructuredObservationsFromClause(
      clause,
      sourceType,
      sourceId,
      sourceDate,
    );

    if (structured.length > 0) {
      for (const obs of structured) {
        if (!seenKeysForSource.has(obs.clusterKey)) {
          seenKeysForSource.add(obs.clusterKey);
          collected.push(obs);
        }
      }
      continue;
    }

    // 兜底：保留带明确行为锚点的通用规律句，通过实词重合度跨日期聚类
    if (!hasConcreteBehavioralAnchor(clause)) {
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
): { duplicate: boolean; supersedeIds: string[] } => {
  const clusterTokens = extractSubstantiveTokens(`${cluster.title} ${cluster.content}`);
  const supersedeIds: string[] = [];

  for (const existing of existingItems) {
    if (existing.status !== 'active' || existing.invalidAt !== null) {
      continue;
    }
    if (cluster.slotTag && existing.tags.includes(cluster.slotTag)) {
      if (
        existing.privacyLevel === 'local_only'
        || existing.privacyLevel === 'excluded_from_ai'
      ) {
        // 严禁把仅本地/禁止AI访问的同槽位记忆降级或覆写为 standard 记忆
        return { duplicate: true, supersedeIds: [] };
      }
      if (
        cluster.profileField
        && existing.content.includes(cluster.profileField.valueText)
      ) {
        return { duplicate: true, supersedeIds: [] };
      }
      // 同一演化槽位（如 sleep_target 从 23:00 演变为 00:30）：归档旧 log_derived 记忆并允许写入新值
      if (existing.authority === 'log_derived') {
        supersedeIds.push(existing.id);
      }
      continue;
    }
    if (!cluster.slotTag && existing.domain === cluster.domain && existing.title === cluster.title) {
      return { duplicate: true, supersedeIds: [] };
    }
    if (existing.domain === cluster.domain) {
      const existingTokens = new Set(
        extractSubstantiveTokens(`${existing.title} ${existing.content}`),
      );
      const { jaccard, shared } = computeTokenJaccard(existingTokens, clusterTokens);
      if (shared >= 2 && jaccard >= 0.7) {
        return { duplicate: true, supersedeIds: [] };
      }
    }
  }

  return { duplicate: false, supersedeIds };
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
  const nowIso = input.nowIso ?? new Date().toISOString();
  const isAborted = () => Boolean(input.shouldAbort?.());
  const parsedNowMs = Date.parse(nowIso);
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const lookbackDays = Math.max(1, Math.trunc(input.lookbackDays ?? DEFAULT_LOOKBACK_DAYS));
  const decayAfterDays = Math.max(1, Math.trunc(input.decayAfterDays ?? DEFAULT_DECAY_AFTER_DAYS));

  const dayStartHour = input.dbData?.settings?.schedule?.dayStartHour;
  const nowDateStr = formatLocalDateFromIso(new Date(nowMs), dayStartHour);
  const cutoffDateStr = formatLocalDateFromIso(new Date(nowMs - lookbackDays * MS_PER_DAY), dayStartHour);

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

  const journalEntries = Object.entries(input.dbData.journals ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  for (const [dateKey, journal] of journalEntries) {
    if (!journal) continue;
    const dateStr = normalizeIsoDate(journal.date || dateKey);
    if (!dateStr || dateStr < cutoffDateStr || dateStr > nowDateStr) {
      continue;
    }
    scannedJournals += 1;
    const observations = extractObservationsFromText(
      journal.lifeLog ?? '',
      'journal',
      `journal:${dateStr}`,
      dateStr,
    );
    for (const obs of observations) {
      addObservationToClusters(clusters, clusterByKey, obs);
    }
  }

  const reviewEntries = [...(input.dbData.weeklyReviews ?? [])].sort((a, b) =>
    (a.endDate || a.startDate || '').localeCompare(b.endDate || b.startDate || ''),
  );
  for (const review of reviewEntries) {
    if (!review || review.deletedAt) {
      continue;
    }
    const startDate = normalizeIsoDate(review.startDate);
    const endDate = normalizeIsoDate(review.endDate) ?? startDate;
    if (!endDate || endDate < cutoffDateStr || (startDate && startDate > nowDateStr)) {
      continue;
    }
    scannedReviews += 1;
    const combinedText = [review.content ?? '', review.nextWeekPlan ?? '']
      .filter((part) => part.trim().length > 0)
      .join('\n');
    const observations = extractObservationsFromText(
      combinedText,
      'weeklyReview',
      `weeklyReview:${review.id}`,
      endDate,
    );
    for (const obs of observations) {
      addObservationToClusters(clusters, clusterByKey, obs);
    }
  }

  // 补充扫描已结束的常规用户聊天消息（排除已删除/无痕会话与疑似凭证语句），避免仅在聊天提及的跨日习惯遗漏
  const deletedSessionIds = new Set<string>(
    (input.dbData.aiChatSessions ?? [])
      .filter((sess) => Boolean((sess as unknown as { deletedAt?: unknown })?.deletedAt))
      .map((sess) => sess.id),
  );
  const chatEntries = [...(input.dbData.aiChatMessages ?? [])].sort((a, b) =>
    (a.createdAt || '').localeCompare(b.createdAt || ''),
  );
  for (const msg of chatEntries) {
    const legacyDeleted = Boolean((msg as unknown as { deletedAt?: unknown })?.deletedAt);
    if (
      !msg
      || legacyDeleted
      || Boolean(msg.clearedAt)
      || msg.contextExcluded === true
      || (typeof msg.sessionId === 'string' && (msg.sessionId.startsWith('incognito:') || deletedSessionIds.has(msg.sessionId)))
      || msg.role !== 'user'
      || msg.status !== 'complete'
    ) {
      continue;
    }
    const msgDate = normalizeIsoDate(msg.createdAt, dayStartHour);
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
    const observations = extractObservationsFromText(
      rawText,
      'chat',
      `chat:${msg.id}`,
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
  const existingSemantic = input.memoryRepo.searchMemories({
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: true,
    includeLocalOnly: true,
    memoryTypes: ['semantic'],
    touchLastAccessed: false,
    limit: 200,
    nowIso,
  });

  for (const cluster of clusters) {
    if (isAborted()) {
      break;
    }
    if (cluster.dates.size < MIN_EVIDENCE_DATES) {
      continue;
    }
    if (
      isBarnumOrVagueStatement(cluster.content)
      || isBarnumOrVagueStatement(cluster.title)
      || containsSensitiveCredential(cluster.content).matched
      || containsSensitiveCredential(cluster.title).matched
    ) {
      continue;
    }

    const sortedDates = [...cluster.dates].sort();
    const validFrom = `${sortedDates[0]!}T00:00:00.000Z`;
    const lastConfirmedAt = `${sortedDates[sortedDates.length - 1]!}T00:00:00.000Z`;
    const confidence = Math.min(0.95, 0.65 + sortedDates.length * 0.06);
    const provenances = [...cluster.provenances.values()];

    const dupCheck = analyzeSlotDuplicateOrSupersede(existingSemantic, cluster);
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
        const removeIdx = existingSemantic.findIndex((item) => item.id === oldId);
        if (removeIdx >= 0) {
          existingSemantic.splice(removeIdx, 1);
        }
      }
      existingSemantic.push({
        ...created,
        score: 1,
        relevanceScore: 1,
      });
      promotedSemantic += 1;
    }

    if (cluster.profileField && !containsSensitiveCredential(cluster.profileField.valueText).matched) {
      const { fieldKey, valueText } = cluster.profileField;
      if (!isBarnumOrVagueStatement(valueText)) {
        const existingField = input.memoryRepo.getProfileField(fieldKey);
        if (
          existingField?.privacyLevel === 'excluded_from_ai'
          || existingField?.privacyLevel === 'local_only'
        ) {
          skippedExcluded += 1;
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
            proposedProfileUpdates += 1;
          }
        }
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
  const activeMemories =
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

  for (const item of activeMemories) {
    if (isAborted()) {
      break;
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
      const archived = input.memoryRepo.updateMemoryItem(item.id, {
        status: 'archived',
        actor: 'ai',
        reason: 'Ebbinghaus decay archival',
        nowIso,
      });
      if (archived) {
        archivedByDecay += 1;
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
