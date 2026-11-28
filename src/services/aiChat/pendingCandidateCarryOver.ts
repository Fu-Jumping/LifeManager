import type {
  AIAssistantParsePayload,
  AIChatPendingCandidateRef,
} from '../../types/ai';

/**
 * 会话级候选池（2026-10-25 立项计划 S2/S4）：
 * - buildPendingCandidateRefs：把一轮 capture 产出的候选载荷摘要化入池（同轮序号定位）。
 * - applyPendingCandidateFieldCarryOver：对新一轮 taskUpdates/tasks 候选做
 *   「同实体匹配 + 空字段沿用」——只补空字段（planDate/startTime/endTime），
 *   绝不覆盖模型显式给出的值；与相对日期偏移（applyRelativeDateShiftToTaskUpdateCandidates）
 *   串联时先偏移后沿用。
 * 匹配规则说明：计划原文「复用 resolveUniqueTaskUpdateTarget 评分」针对的是对本地
 * 任务列表的指认；池条目没有任务列表上下文，此处按归一化同名/包含匹配（确定性、可单测）。
 */

const MAX_POOL_ENTRIES = 10;

const normalizeEntityName = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';

const truncateSummary = (value: string): string =>
  value.length > 200 ? `${value.slice(0, 200)}…` : value;

const summarizePayload = (kind: string, payload: Record<string, unknown>): string => {
  if (kind === 'tasks') {
    const parts = [
      `新建任务「${String(payload.title ?? '')}」`,
      payload.planDate ? `planDate=${String(payload.planDate)}` : '',
      payload.startTime ? `startTime=${String(payload.startTime)}` : '',
      payload.endTime ? `endTime=${String(payload.endTime)}` : '',
    ].filter(Boolean);
    return truncateSummary(parts.join('，'));
  }
  if (kind === 'taskUpdates') {
    const target = payload.targetHint ?? payload.targetTitle ?? payload.taskTitle ?? payload.title ?? '';
    const parts = [
      `调整「${String(target)}」`,
      payload.planDate ? `planDate=${String(payload.planDate)}` : '',
      payload.startTime ? `startTime=${String(payload.startTime)}` : '',
      payload.endTime ? `endTime=${String(payload.endTime)}` : '',
      payload.status ? `status=${String(payload.status)}` : '',
    ].filter(Boolean);
    return truncateSummary(parts.join('，'));
  }
  return truncateSummary(`${kind}：${JSON.stringify(payload)}`);
};

const POOL_KINDS: ReadonlyArray<keyof AIAssistantParsePayload> = [
  'tasks',
  'taskUpdates',
  'dietCandidates',
  'habitCandidates',
  'habitRecordCandidates',
  'focusCandidates',
  'projectProgressCandidates',
  'memoryDrafts',
];

export const buildPendingCandidateRefs = (
  payload: AIAssistantParsePayload,
  nowIso: string,
): AIChatPendingCandidateRef[] => {
  const refs: AIChatPendingCandidateRef[] = [];
  for (const kind of POOL_KINDS) {
    const items = payload[kind];
    if (!Array.isArray(items)) {
      continue;
    }
    items.forEach((item, index) => {
      if (!item || typeof item !== 'object') {
        return;
      }
      refs.push({
        kind: kind as AIChatPendingCandidateRef['kind'],
        index,
        payload: item,
        summary: summarizePayload(kind, item as Record<string, unknown>),
        createdAt: nowIso,
      });
    });
  }
  // 单候选字段（sleepCandidate / waterCandidate / weeklyReviewDraft）也入池。
  for (const kind of ['sleepCandidate', 'waterCandidate', 'weeklyReviewDraft'] as const) {
    const item = payload[kind];
    if (item && typeof item === 'object') {
      refs.push({
        kind,
        index: 0,
        payload: item,
        summary: summarizePayload(kind, item as Record<string, unknown>),
        createdAt: nowIso,
      });
    }
  }
  return refs;
};

/** 同类型同摘要去重合并、保留最近 MAX_POOL_ENTRIES 条（S2 入池规则）。 */
export const mergePendingCandidateRefs = (
  current: AIChatPendingCandidateRef[],
  incoming: AIChatPendingCandidateRef[],
): AIChatPendingCandidateRef[] => {
  const seen = new Set(
    current.map((ref) => `${ref.kind}:${ref.summary}`),
  );
  const merged = [...current];
  for (const ref of incoming) {
    const key = `${ref.kind}:${ref.summary}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(ref);
  }
  return merged.slice(-MAX_POOL_ENTRIES);
};

const entityNameOfPoolPayload = (ref: AIChatPendingCandidateRef): string => {
  const payload = ref.payload as Record<string, unknown> | null;
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  if (ref.kind === 'tasks') {
    return normalizeEntityName(payload.title);
  }
  if (ref.kind === 'taskUpdates') {
    return normalizeEntityName(
      payload.targetHint ?? payload.targetTitle ?? payload.taskTitle ?? payload.title,
    );
  }
  return '';
};

const entityNameOfUpdateCandidate = (candidate: Record<string, unknown>): string =>
  normalizeEntityName(
    candidate.targetHint ?? candidate.targetTitle ?? candidate.taskTitle ?? candidate.title,
  );

const matchesEntity = (poolName: string, candidateName: string): boolean => {
  if (!poolName || !candidateName) {
    return false;
  }
  if (poolName === candidateName) {
    return true;
  }
  const shorter = poolName.length <= candidateName.length ? poolName : candidateName;
  const longer = shorter === poolName ? candidateName : poolName;
  return shorter.length >= 2 && longer.includes(shorter);
};

const isEmptyField = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

const CARRY_OVER_FIELDS = ['planDate', 'startTime', 'endTime'] as const;

// 包3 G8：睡眠/饮水单候选跨轮日期沿用的指代守卫——用户本轮文本明确指代前文
// （「昨晚那个改成 8 小时」「之前那个改一下」）才沿用池条目日期。「刚才/刚刚」
// 指向现实中的近期事件而非前文候选，刻意不入表（「刚才喝了 300ml」指刚才喝水
// 这个动作，日期就是今天）；饮食多候选不做沿用（实体名重复率高，如「牛奶」，
// 名称包含匹配会把今天的记录误沿用成昨天）。
const SINGLE_CANDIDATE_ANAPHORA_PATTERN = /那个|之前|上一?(?:条|个|次)|刚才说的/u;

const SINGLE_CANDIDATE_KINDS = ['sleepCandidate', 'waterCandidate'] as const;

type SingleCandidateKind = (typeof SINGLE_CANDIDATE_KINDS)[number];

const carryOverSingleCandidateDate = (
  payload: AIAssistantParsePayload,
  pendingCandidates: AIChatPendingCandidateRef[],
  userText: string | undefined,
): boolean => {
  const normalizedText = userText?.trim() ?? '';
  if (!normalizedText || !SINGLE_CANDIDATE_ANAPHORA_PATTERN.test(normalizedText)) {
    return false;
  }

  let changed = false;
  for (const kind of SINGLE_CANDIDATE_KINDS) {
    const target = payload[kind];
    if (!target || typeof target !== 'object') {
      continue;
    }
    const record = target as unknown as Record<string, unknown>;
    if (!isEmptyField(record.date)) {
      continue;
    }
    const poolEntry = pendingCandidates.find((ref) => ref.kind === kind);
    const poolPayload = poolEntry?.payload;
    if (!poolPayload || typeof poolPayload !== 'object') {
      continue;
    }
    const poolDate = (poolPayload as Record<string, unknown>).date;
    if (!isEmptyField(poolDate) && typeof poolDate === 'string') {
      record.date = poolDate;
      changed = true;
    }
  }
  return changed;
};

type CarryOverTarget = Record<string, unknown> & {
  planDate?: string;
  startTime?: string;
  endTime?: string;
};

const carryOverFromPool = (
  target: CarryOverTarget,
  poolEntries: AIChatPendingCandidateRef[],
  candidateName: string,
): void => {
  for (const ref of poolEntries) {
    if (!matchesEntity(entityNameOfPoolPayload(ref), candidateName)) {
      continue;
    }
    const payload = ref.payload as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object') {
      continue;
    }
    for (const field of CARRY_OVER_FIELDS) {
      if (isEmptyField(target[field]) && !isEmptyField(payload[field])) {
        target[field] = payload[field] as string;
      }
    }
  }
};

/**
 * S4 核心：对新一轮 parse 载荷做池字段沿用。tasks/taskUpdates 沿用走克隆改写、
 * 不修改入参候选；sleep/water 单候选 date 沿用（包3 G8）直接改写候选对象——
 * 该载荷由当轮 parse 结果所有，与 applyRelativeDateShiftToTaskUpdateCandidates
 * 的就地修正同风格。池为空或无命中时原样返回。
 * 包3 G8：options.userText 提供且命中指代词时，sleep/water 单候选的空 date
 * 可沿用池条目日期（跨天「昨晚那个…」场景）；显式日期绝不覆盖。
 */
export const applyPendingCandidateFieldCarryOver = (
  payload: AIAssistantParsePayload,
  pendingCandidates: AIChatPendingCandidateRef[],
  options: { userText?: string } = {},
): AIAssistantParsePayload => {
  if (pendingCandidates.length === 0) {
    return payload;
  }
  const poolEntityEntries = pendingCandidates.filter(
    (ref) => ref.kind === 'tasks' || ref.kind === 'taskUpdates',
  );
  const singleCandidateChanged = carryOverSingleCandidateDate(payload, pendingCandidates, options.userText);
  if (poolEntityEntries.length === 0) {
    return singleCandidateChanged ? { ...payload } : payload;
  }

  let changed = false;
  const nextUpdates = (payload.taskUpdates ?? []).map((candidate) => {
    // 克隆后改写：沿用只作用于返回的新载荷，不污染调用方原候选对象。
    const record = { ...(candidate as unknown as Record<string, unknown>) } as CarryOverTarget;
    const before = JSON.stringify([record.planDate, record.startTime, record.endTime]);
    carryOverFromPool(record, poolEntityEntries, entityNameOfUpdateCandidate(record));
    if (JSON.stringify([record.planDate, record.startTime, record.endTime]) !== before) {
      changed = true;
    }
    return record as unknown as AIAssistantParsePayload['taskUpdates'][number];
  });

  const nextTasks = payload.tasks.map((candidate) => {
    const record = { ...(candidate as unknown as Record<string, unknown>) } as CarryOverTarget;
    const before = JSON.stringify([record.planDate, record.startTime, record.endTime]);
    carryOverFromPool(
      record,
      poolEntityEntries,
      normalizeEntityName(record.title),
    );
    if (JSON.stringify([record.planDate, record.startTime, record.endTime]) !== before) {
      changed = true;
    }
    return record as unknown as AIAssistantParsePayload['tasks'][number];
  });

  if (!changed) {
    return payload;
  }
  return {
    ...payload,
    tasks: nextTasks,
    taskUpdates: nextUpdates,
  };
};
