import type { ChatClarificationStatusByQuestionId } from '../../../components/AIAssistant/chatCards';
import type {
  AIAssistantAutoActionExecutionHistoryItem,
  AIAssistantUndoableAutoAction,
} from '../../../services/aiAssistantAutoActions';
import {
  clearLocalAIAssistantDraft,
  getLocalAIAssistantDraftScopeKey,
  readLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../../../services/aiAssistantDraftStorage';
import {
  WEB_SEARCH_CONSENT_CLARIFICATION_ID,
  type RunAIChatTurnInput,
} from '../../../services/aiChatOrchestrator';
import {
  normalizeAIReasoningEffort,
  normalizeAIReplyLength,
} from '../../../shared/ai/modelRuntimeSettings';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import { createEmptyAIAssistantParsePayload } from '../../../shared/ai/schemas';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  getFallbackTaskStatus,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from '../../../shared/taskDefaults';
import { WELCOME_QUICK_TASK_MODES } from '../../../shared/ai/quickTaskModes';
import type { AppSettings, Habit, Task } from '../../../types';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantLaunchIntent,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantRecallResult,
  AIAssistantTaskCandidate,
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
  AIClarificationState,
  AIFreeformChatHistoryEntry,
  AIMemoryCard,
  AIModelRuntimeSettings,
} from '../../../types/ai';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { formatIsoDateLocal } from '../../../utils/dateFormatting';
import { isActiveHabit } from '../../../utils/syncFilters';

/** 自由对话携带的近期会话历史上限（保留 20 轮对话，交由主进程 contextHygiene 按 token 智能压缩）。 */
export const MAX_CHAT_HISTORY_ENTRIES = 40;

export interface CandidateUiMeta {
  taskIds: string[];
  taskUpdateIds: string[];
  projectProgressIds: string[];
  focusIds: string[];
  dietIds: string[];
  habitRecordIds: string[];
  habitIds: string[];
  memoryDraftIds: string[];
  waterIntakeIds: string[];
}

export type MemorySectionKey = 'active' | 'pending' | 'archived';
export type MemoryFilterKey = 'all' | MemorySectionKey;

export type WorkingDraftSnapshot = Pick<
  AIAssistantLocalDraftSnapshot,
  | 'input'
  | 'parseResult'
  | 'recallQuery'
  | 'recallResult'
  | 'coachInput'
  | 'coachResult'
  | 'chatComposerText'
  | 'chatInspectorOpen'
  | 'chatInspectorSelection'
>;

export interface MergedChatExecutionHistoryItem extends AIAssistantAutoActionExecutionHistoryItem {
  undoneAt?: string;
  undoAvailable?: boolean;
}

export interface ChatPersistTurnBundle {
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  proposals?: AIActionProposal[];
  executions?: AIActionExecution[];
  clarifications?: AIClarificationState[];
  session?: AIChatSession | null;
}

// 双澄清面收口（2026-11-11 拍板）：解析面板的追问交互已下线，草稿留存合同
// 保留旧字段形状（兼容已存草稿），页面侧恒写入空值、恢复时忽略。
export const EMPTY_CLARIFICATION_THREAD_DRAFT = {
  baseInput: '',
  followUps: [] as string[],
};

export const EMPTY_CLARIFICATION_SELECTION_DRAFT: Record<string, string[]> = {};

export const EMPTY_CANDIDATE_UI_META: CandidateUiMeta = {
  taskIds: [],
  taskUpdateIds: [],
  projectProgressIds: [],
  focusIds: [],
  dietIds: [],
  habitRecordIds: [],
  habitIds: [],
  memoryDraftIds: [],
  waterIntakeIds: [],
};

export const MEMORY_STATUS_META: Record<
  AIMemoryCard['status'],
  { label: string; color: string }
> = {
  pending: { label: '待确认', color: 'orange' },
  active: { label: '已确认', color: 'green' },
  archived: { label: '已归档', color: 'default' },
};

export const MEMORY_KIND_LABELS: Record<AIMemoryCard['kind'], string> = {
  preference: '偏好习惯',
  routine: '作息规律',
  long_term_goal: '长期目标',
  academic_context: '学业背景',
  recurring_blocker: '反复卡点',
  effective_method: '有效方法',
  stable_constraint: '稳定限制',
};

export const MEMORY_RISK_META: Record<AIMemoryCard['riskLevel'], { label: string; color: string }> = {
  low: { label: '低风险', color: 'green' },
  medium: { label: '中风险', color: 'orange' },
  high: { label: '高风险', color: 'red' },
};

export const RECALL_CONFIDENCE_META = {
  high: { label: '高可信', color: 'green' },
  medium: { label: '中可信', color: 'blue' },
  low: { label: '低可信', color: 'orange' },
} satisfies Record<NonNullable<AIAssistantRecallResult['summary']>['confidence'], {
  label: string;
  color: string;
}>;

export const RECALL_DOMINANT_SOURCE_ALERT_META = {
  mixed: { type: 'success', message: '已确认记忆与历史记录交叉支撑' },
  'confirmed-memory': { type: 'success', message: '当前回答主要来自已确认记忆' },
  'history-only': { type: 'warning', message: '当前回答仅基于历史记录推断' },
  none: { type: 'info', message: '当前没有找到可用回看依据' },
} satisfies Record<NonNullable<AIAssistantRecallResult['summary']>['dominantSource'], {
  type: 'success' | 'warning' | 'info';
  message: string;
}>;

export const EVIDENCE_SOURCE_TYPE_LABELS = {
  memory: '已确认记忆',
  task: '任务',
  journal: '日记录',
  weeklyReview: '周回顾',
  sleepRecord: '睡眠记录',
  dietRecord: '饮食记录',
  waterRecord: '饮水记录',
  course: '课程',
  wellness: '健康记录',
  habit: '习惯',
  focus: '专注',
  semester: '学期',
  countdown: '倒计时',
  note: '笔记',
  systemSummary: '系统摘要',
  web: '网页来源',
} satisfies Record<AIAssistantRecallResult['matchedEvidence'][number]['sourceType'], string>;

export const RECALL_INPUT_PLACEHOLDER = '例如：我上周是怎么安排课程复习的？';
export const COACH_INPUT_PLACEHOLDER = '例如：帮我围绕下周课程和学习任务，排一下复习推进顺序。';
export const PENDING_MEMORY_HINT = '待确认记忆不会直接作为已确认事实使用';

/** 对话输入区快捷指令（模块常量：派生自单一真源，引用稳定）。 */
export const CHAT_COMPOSER_QUICK_PHRASES: string[] = WELCOME_QUICK_TASK_MODES.map(
  (mode) => mode.label,
);

/**
 * 历史页签执行 kind 映射（侧边栏#1）：按 execution.commandName 前缀归类到
 * 自动动作历史条目 kind，缺省按任务状态变更处理。
 */
export const EXECUTION_HISTORY_KIND_RULES: ReadonlyArray<{
  match: (commandName: string) => boolean;
  kind: AIAssistantUndoableAutoAction['kind'];
}> = [
  { match: (commandName) => commandName === 'journal.appendDailySummary', kind: 'daily-summary-append' },
  { match: (commandName) => commandName.startsWith('weeklyReview.'), kind: 'weekly-review-append' },
  { match: (commandName) => commandName.startsWith('task.'), kind: 'task-status-update' },
  { match: (commandName) => commandName.includes('.'), kind: 'agent-undo-token' },
];

export const resolveExecutionHistoryKind = (
  commandName: string,
): AIAssistantUndoableAutoAction['kind'] =>
  EXECUTION_HISTORY_KIND_RULES.find((rule) => rule.match(commandName))?.kind
  ?? 'task-status-update';

export const normalizeDraftText = (value?: string | null): string => value?.trim() ?? '';

export const resolveEntryDraftBaseline = (
  entryContext?: AIAssistantEntryContext | null,
): { intent: AIAssistantLaunchIntent; text: string } | null => {
  if (!entryContext || entryContext.source === 'ai-assistant') {
    return null;
  }

  const normalizedSuggestedInput = normalizeDraftText(entryContext.suggestedInput);
  if (!normalizedSuggestedInput) {
    return null;
  }

  return {
    intent: entryContext.initialIntent ?? 'parse',
    text: normalizedSuggestedInput,
  };
};

export const hasMeaningfulWorkingDraftContent = (
  draft: WorkingDraftSnapshot,
  entryContext?: AIAssistantEntryContext | null,
): boolean => {
  const baseline = resolveEntryDraftBaseline(entryContext);
  const normalizedInput = normalizeDraftText(draft.input);
  const normalizedRecallQuery = normalizeDraftText(draft.recallQuery);
  const normalizedCoachInput = normalizeDraftText(draft.coachInput);
  const normalizedChatComposerText = normalizeDraftText(draft.chatComposerText);
  const hasParseInput = Boolean(
    normalizedInput
    && !(baseline?.intent === 'parse' && normalizedInput === baseline.text),
  );
  const hasRecallInput = Boolean(
    normalizedRecallQuery
    && !(baseline?.intent === 'recall' && normalizedRecallQuery === baseline.text),
  );
  const hasCoachInput = Boolean(
    normalizedCoachInput
    && !(baseline?.intent === 'coach' && normalizedCoachInput === baseline.text),
  );
  const hasChatComposerInput = Boolean(
    normalizedChatComposerText
    && normalizedChatComposerText !== normalizedInput
    && !(baseline && normalizedChatComposerText === baseline.text),
  );

  return (
    hasParseInput
    || hasChatComposerInput
    || Boolean(draft.parseResult)
    || hasRecallInput
    || Boolean(draft.recallResult)
    || hasCoachInput
    || Boolean(draft.coachResult)
  );
};

export const readMeaningfulRecoverableDraft = (
  entryContext?: AIAssistantEntryContext | null,
): AIAssistantLocalDraftSnapshot | null => {
  const snapshot = readLocalAIAssistantDraft(entryContext);
  if (!snapshot) {
    return null;
  }

  if (hasMeaningfulWorkingDraftContent(snapshot, entryContext)) {
    return snapshot;
  }

  clearLocalAIAssistantDraft(entryContext);
  return null;
};

export const formatDate = (date: Date): string => formatIsoDateLocal(date);

/**
 * 2026-11-12 跨日草稿提示（D5）：日记草稿候选没有日期字段，确认恒写入当前生效日期
 * （无入口日期时该日期跨零点自动翻到今天）。解析日期与生效日期不一致且有日记草稿时
 * 返回提示文案，避免「昨晚解析的内容写进今天」或「写入冻结的入口查看日」错位。
 */
export const buildCrossDayDraftNotice = (
  parsedAt: string | null | undefined,
  parsedResult: AIAssistantParseResult | null,
  targetDate: string,
  dayStartHour = 0,
): string | null => {
  const draft = parsedResult?.parsed.dailySummaryDraft;
  if (!draft || !parsedAt || !targetDate) {
    return null;
  }
  const hasDraftContent = Boolean(draft.appendText?.trim())
    || draft.showInLibrary === true
    || draft.showInLibrary === false;
  if (!hasDraftContent) {
    return null;
  }
  const parsedTime = new Date(parsedAt).getTime();
  if (!Number.isFinite(parsedTime)) {
    return null;
  }
  const parsedDate = formatLogicalDate(new Date(parsedTime), dayStartHour);
  if (parsedDate === targetDate) {
    return null;
  }
  const formatChineseDate = (isoDate: string): string => {
    const [, month, day] = isoDate.split('-');
    return `${Number(month)} 月 ${Number(day)} 日`;
  };
  const targetIsToday = targetDate === formatLogicalDate(new Date(), dayStartHour);
  return targetIsToday
    ? `草稿产生于 ${formatChineseDate(parsedDate)}，确认后将写入今天（${formatChineseDate(targetDate)}）的每日总结`
    : `草稿产生于 ${formatChineseDate(parsedDate)}，确认后将写入 ${formatChineseDate(targetDate)} 的每日总结`;
};

export const addDays = (date: Date, days: number): Date => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

export const createDateFromDateString = (value: string): Date => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return new Date();
  }

  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    12,
    0,
    0,
    0,
  );
};

export const formatDateTimeLabel = (value?: string | null): string | null => {
  if (!value) {
    return null;
  }

  const normalized = value.trim();
  // AI-16：含时区后缀的 ISO 串转为本地 YYYY-MM-DD HH:mm 展示，消除慢 8 小时。
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) {
    const parsedMs = Date.parse(normalized);
    if (Number.isFinite(parsedMs)) {
      const localDate = new Date(parsedMs);
      const pad2 = (n: number): string => String(n).padStart(2, '0');
      return `${localDate.getFullYear()}-${pad2(localDate.getMonth() + 1)}-${pad2(localDate.getDate())} ${pad2(localDate.getHours())}:${pad2(localDate.getMinutes())}`;
    }
  }
  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/);
  if (match) {
    return `${match[1]} ${match[2]}`;
  }

  if (normalized.length >= 16) {
    return normalized.slice(0, 16).replace('T', ' ');
  }

  return normalized;
};

export const getWeekRange = (
  date: Date,
  startOfWeek: 0 | 1 = 1,
): { start: string; end: string } => {
  const start = new Date(date);
  const dayIndex = (date.getDay() - startOfWeek + 7) % 7;

  start.setDate(date.getDate() - dayIndex);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);

  return {
    start: formatDate(start),
    end: formatDate(end),
  };
};

export const shiftWeekRange = (
  range: { start: string; end: string },
  weekOffset: number,
): { start: string; end: string } => {
  if (weekOffset === 0) {
    return range;
  }

  const startDate = createDateFromDateString(range.start);
  startDate.setDate(startDate.getDate() + weekOffset * 7);
  const endDate = createDateFromDateString(range.end);
  endDate.setDate(endDate.getDate() + weekOffset * 7);
  return {
    start: formatDate(startDate),
    end: formatDate(endDate),
  };
};

export const normalizeParsedPayload = (
  payload: Partial<AIAssistantParsePayload>,
): AIAssistantParsePayload => {
  const base = createEmptyAIAssistantParsePayload();

  return {
    ...base,
    ...payload,
    clarifications: payload.clarifications ?? base.clarifications,
    clarificationQuestions: payload.clarificationQuestions ?? base.clarificationQuestions,
    tasks: payload.tasks ?? base.tasks,
    taskUpdates: payload.taskUpdates ?? base.taskUpdates,
    projectProgressCandidates: payload.projectProgressCandidates ?? base.projectProgressCandidates,
    focusCandidates: payload.focusCandidates ?? base.focusCandidates,
    dietCandidates: payload.dietCandidates ?? base.dietCandidates,
    habitRecordCandidates: payload.habitRecordCandidates ?? base.habitRecordCandidates,
    habitCandidates: payload.habitCandidates ?? base.habitCandidates,
    waterCandidate: payload.waterCandidate
      ? {
        ...payload.waterCandidate,
        intakes: payload.waterCandidate.intakes ?? [],
      }
      : base.waterCandidate,
    memoryDrafts: payload.memoryDrafts ?? base.memoryDrafts,
  };
};

export const normalizeTaskCandidateText = (value?: string): string =>
  (value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();

export const inferFallbackTaskScene = (
  candidate: Pick<AIAssistantParsePayload['tasks'][number], 'title' | 'description' | 'scene'>,
): NonNullable<AIAssistantParsePayload['tasks'][number]['scene']> => {
  return normalizeAIAssistantTaskScene(candidate.scene)
    ?? inferTaskSceneFromText(candidate.title, candidate.description)
    ?? getFallbackTaskScene();
};

export const applyTaskCandidateDefaults = (
  candidate: AIAssistantParsePayload['tasks'][number],
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParsePayload['tasks'][number] => ({
  ...candidate,
  scene: inferFallbackTaskScene(candidate),
  quadrant: candidate.quadrant ?? getFallbackTaskQuadrant(),
  status: candidate.status ?? getFallbackTaskStatus(),
  color: candidate.color?.trim() || getDefaultTaskColorFromSettings(settings),
});

export const applyTaskDefaultsToPayload = (
  payload: AIAssistantParsePayload,
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParsePayload => ({
  ...payload,
  tasks: payload.tasks.map((candidate) => applyTaskCandidateDefaults(candidate, settings)),
});

export const normalizeParseResult = (
  result: AIAssistantParseResult,
  settings: Pick<AppSettings, 'general'> | null,
): AIAssistantParseResult => ({
  ...result,
  parsed: applyTaskDefaultsToPayload(normalizeParsedPayload(result.parsed), settings),
});

export const createTaskCandidateFingerprint = (
  candidate: AIAssistantParsePayload['tasks'][number],
): string => [
  normalizeTaskCandidateText(candidate.title),
  normalizeTaskCandidateText(candidate.planDate),
  candidate.scene ?? '',
  candidate.quadrant ?? '',
  candidate.status ?? '',
  candidate.isDailyPlan ? 'daily' : 'normal',
].join('|');

export const filterConfirmedTaskCandidates = (
  payload: AIAssistantParsePayload,
  confirmedTaskFingerprints: ReadonlySet<string>,
): AIAssistantParsePayload => {
  if (confirmedTaskFingerprints.size === 0 || payload.tasks.length === 0) {
    return payload;
  }

  return {
    ...payload,
    tasks: payload.tasks.filter(
      (candidate) => !confirmedTaskFingerprints.has(createTaskCandidateFingerprint(candidate)),
    ),
  };
};

export const cloneEntryContext = (
  value?: AIAssistantEntryContext | null,
): AIAssistantEntryContext | null => (value ? { ...value } : null);

export const AI_CHAT_SESSION_ID_PREFIX = 'ai-chat-session';

export const DEFAULT_CHAT_TOOL_STATE: AIAssistantDefaultToolState = {
  localRecords: true,
  webSearch: false,
  knowledgeBase: false,
  mcp: false,
};

export const DEFAULT_CHAT_ENTRY_CONTEXT: AIAssistantEntryContext<'ai-assistant'> = {
  requestId: 'ai-chat-root',
  source: 'ai-assistant',
  currentPage: 'ai-assistant',
  sourceLabel: 'AI 助手',
  description: 'AI 助手',
  initialIntent: 'parse',
};

export const resolveAIChatTopicKeys = (
  entryContext: AIAssistantEntryContext | null | undefined,
  activeDate: string,
): string[] => {
  const scopeKey = getLocalAIAssistantDraftScopeKey(entryContext);
  return [
    scopeKey,
    `${scopeKey}|activeDate:${activeDate}`,
  ];
};

export const createAIChatSessionId = (topicKey: string): string =>
  `${AI_CHAT_SESSION_ID_PREFIX}:${topicKey.replace(/[^\w:-]+/g, '-')}`;

// 「新对话」必须用唯一 id：确定性 id 会与已持久化的 fallback 会话撞车，
// 导致新会话首条消息 upsert 到旧会话上。
export const createEphemeralAIChatSessionId = (topicKey: string): string =>
  `${AI_CHAT_SESSION_ID_PREFIX}:${topicKey.replace(/[^\w:-]+/g, '-')}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

export const DEFAULT_CHAT_SESSION_TITLE = 'AI 助手';

export const shouldDeriveConversationTitle = (session: AIChatSession): boolean =>
  !session.title?.trim() || session.title.trim() === DEFAULT_CHAT_SESSION_TITLE;

export const createTransientAIChatSession = (input: {
  topicKey: string;
  activeDate: string;
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  id?: string;
}): AIChatSession => {
  const nowIso = new Date().toISOString();
  return {
    id: input.id ?? createAIChatSessionId(input.topicKey),
    title: DEFAULT_CHAT_SESSION_TITLE,
    source: 'ai-assistant',
    topicKey: input.topicKey,
    activeDate: input.activeDate,
    runtimeSettings: input.runtimeSettings,
    toolState: input.toolState,
    createdAt: nowIso,
    updatedAt: nowIso,
    archivedAt: null,
  };
};

export const normalizeChatToolState = (
  value?: Partial<AIAssistantDefaultToolState> | null,
): AIAssistantDefaultToolState => ({
  ...DEFAULT_CHAT_TOOL_STATE,
  ...(value ?? {}),
});

export const normalizeChatRuntimeSettings = (
  value: AIModelRuntimeSettings | undefined,
  fallback: AIModelRuntimeSettings,
): AIModelRuntimeSettings => {
  const modelSource = value?.modelSource ?? fallback.modelSource;
  const providerPreset = value?.providerPreset ?? fallback.providerPreset;
  return {
    ...fallback,
    ...(value ?? {}),
    model: value?.model?.trim() || fallback.model,
    reasoningEffort: normalizeAIReasoningEffort(
      value?.reasoningEffort ?? fallback.reasoningEffort,
    ),
    replyLength: normalizeAIReplyLength(
      value?.replyLength ?? fallback.replyLength,
    ),
    ...(modelSource ? { modelSource } : {}),
    ...(providerPreset ? { providerPreset } : {}),
  };
};

export interface ResolveSessionEffectiveModelInput {
  session: AIChatSession | null | undefined;
  messages: readonly AIChatMessage[];
  globalModel: string;
  globalProviderPreset?: AIProviderPreset;
}

export interface ResolveSessionEffectiveModelResult {
  model: string;
  isExplicitOverride: boolean;
}

/**
 * 解析会话当前应使用的模型与是否属于显式会话级覆盖：
 * - 无会话、无会话模型、或显式标记 `modelSource === 'global'` 时跟随全局模型；
 * - 会话记录的 `providerPreset` 与当前全局服务商不同时解除粘滞跟随全局模型；
 * - 会话最后一条助手消息失败（或非显式覆盖的历史会话尚无成功助手回复）时解除粘滞跟随全局模型；
 * - 其余情况（用户显式选定且未跨服务商未失败，或已有成功回复的同服务商历史会话）保留会话模型。
 */
export const resolveSessionEffectiveModel = ({
  session,
  messages,
  globalModel,
  globalProviderPreset,
}: ResolveSessionEffectiveModelInput): ResolveSessionEffectiveModelResult => {
  const normalizedGlobalModel = globalModel.trim();
  const sessionModel = session?.runtimeSettings?.model?.trim() ?? '';
  const sessionModelSource = session?.runtimeSettings?.modelSource;
  const sessionProviderPreset = session?.runtimeSettings?.providerPreset;

  if (!session || !sessionModel || sessionModelSource === 'global') {
    return {
      model: normalizedGlobalModel,
      isExplicitOverride: false,
    };
  }

  if (
    sessionProviderPreset
    && globalProviderPreset
    && sessionProviderPreset !== globalProviderPreset
  ) {
    return {
      model: normalizedGlobalModel || sessionModel,
      isExplicitOverride: false,
    };
  }

  const assistantMessages = messages.filter((message) => message.role === 'assistant');
  const lastAssistantMessage = assistantMessages[assistantMessages.length - 1];
  const hasFailedLastAssistant = lastAssistantMessage?.status === 'failed';
  const hasCompleteAssistant = assistantMessages.some((message) => message.status === 'complete');

  if (hasFailedLastAssistant) {
    return {
      model: normalizedGlobalModel || sessionModel,
      isExplicitOverride: false,
    };
  }

  if (sessionModelSource !== 'session-override' && !hasCompleteAssistant) {
    return {
      model: normalizedGlobalModel || sessionModel,
      isExplicitOverride: false,
    };
  }

  return {
    model: sessionModel,
    isExplicitOverride: true,
  };
};

export const selectActiveChatSession = (
  sessions: AIChatSession[],
  topicKeys: string[],
): AIChatSession | null => {
  const topicKeySet = new Set(topicKeys);
  const matchingSessions = sessions.filter((session) => (
    !session.archivedAt
    && (
      (session.topicKey && topicKeySet.has(session.topicKey))
      || (!session.topicKey && session.source === 'ai-assistant')
    )
  ));

  return matchingSessions.sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt) || right.createdAt.localeCompare(left.createdAt))[0] ?? null;
};

export const replacePendingProposalMessageId = (
  proposals: AIActionProposal[],
  assistantMessageId: string,
): AIActionProposal[] => proposals.map((proposal) => (
  proposal.messageId === 'assistant-message-pending'
    ? {
        ...proposal,
        messageId: assistantMessageId,
      }
    : proposal
));

// 会话级澄清状态合并：incoming 为最新一轮产出的澄清（每轮 merge 一次，无同轮
// 二次投递路径），同 id 复现即「新一轮又问了同一问题」——incoming 覆盖旧状态，
// 让新一轮 pending 重新可答（固定 id 的星期矛盾/外搜确认与同题哈希 id 均适用）；
// 覆盖后流内旧消息的静态卡按 question.id 查状态表，回到「请在下方卡片中回答」。
export const mergeChatClarificationStates = (
  current: AIClarificationState[],
  incoming: AIClarificationState[],
): AIClarificationState[] => {
  const merged = new Map(current.map((state) => [state.id, state]));
  for (const state of incoming) {
    merged.set(state.id, state);
  }

  return [...merged.values()];
};

// 会话级联网搜索授权：读取已回答的外搜确认澄清（answered + 选项）。
// 'allow-local-context' → 允许带摘要；'send-query-only' → 只发问题；其余视为未授权。
export const readWebSearchConsent = (
  states: AIClarificationState[],
): RunAIChatTurnInput['webSearchConsent'] => {
  const consent = states.find(
    (state) => state.id === WEB_SEARCH_CONSENT_CLARIFICATION_ID && state.status === 'answered',
  );
  const optionId = consent?.selectedOptionIds?.[0];
  if (optionId === 'allow-local-context') {
    return 'allow-local-context';
  }
  if (optionId === 'send-query-only') {
    return 'query-only';
  }
  return undefined;
};

export const createChatMessageId = (role: AIChatMessage['role']): string =>
  `ai-chat-page:${role}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

export const createLocalChatTextMessage = (
  sessionId: string,
  role: AIChatMessage['role'],
  text: string,
  status: AIChatMessage['status'] = 'complete',
  errorMessage?: string,
  id?: string,
): AIChatMessage => ({
  id: id ?? createChatMessageId(role),
  sessionId,
  role,
  createdAt: new Date().toISOString(),
  text,
  status,
  blocks: status === 'failed'
    ? [{ kind: 'warning', warnings: [text] }]
    : [{ kind: 'text', text }],
  ...(errorMessage ? { errorMessage } : {}),
});

// 本地兜底失败轮次：assistantMessageId 传入时复用流式占位预指定的正式消息 id，
// 失败消息原地替换占位（不重挂载）；缺省（非流式轮次）仍由页面生成。
export const createFailedChatTurn = (
  sessionId: string,
  userText: string,
  failureText: string,
  assistantMessageId?: string,
) => ({
  userMessage: createLocalChatTextMessage(sessionId, 'user', userText),
  assistantMessage: createLocalChatTextMessage(
    sessionId,
    'assistant',
    failureText,
    'failed',
    failureText,
    assistantMessageId,
  ),
});

export const estimateTextTokens = (value: string): number =>
  Math.max(0, Math.ceil(value.trim().length / 2));

export const sortMemoryCards = (cards: AIMemoryCard[]): AIMemoryCard[] =>
  [...cards].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

export const filterAndSortAvailableTasks = (
  tasks: Task[] | undefined | null,
): Task[] =>
  (tasks ?? [])
    .filter((task) => !task.deletedAt)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

export const filterAndSortAvailableHabits = (
  habits: Habit[] | undefined | null,
): Habit[] =>
  (habits ?? [])
    .filter(isActiveHabit)
    .sort((left, right) => (
      (right.updatedAt ?? right.createdAt).localeCompare(left.updatedAt ?? left.createdAt)
      || right.title.localeCompare(left.title, 'zh-CN')
    ));

/**
 * 阶段 2（H5 审计化）：任务候选确认改走「候选 → 合成提案 → 风险裁决（执行前
 * 复验）→ 执行 → 执行记录」完整链路——与动作提案确认同一条写库规则；提案与
 * 执行记录持久化后，候选确认同样有审计凭据、可撤销。幂等仍由候选指纹承担。
 */
export const buildTaskCandidateAuditProposal = (
  candidate: AIAssistantTaskCandidate,
  sessionId: string,
): AIActionProposal => ({
  id: `candidate-task:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
  sessionId,
  messageId: 'assistant-message-pending',
  toolName: 'task.create',
  title: '新建任务（候选确认）',
  summary: `确认候选「${candidate.title}」并写入任务管理`,
  arguments: {
    title: candidate.title,
    ...(candidate.description?.trim() ? { description: candidate.description } : {}),
    ...(candidate.planDate?.trim() ? { planDate: candidate.planDate } : {}),
    ...(typeof candidate.estimatedMinutes === 'number'
      ? { estimatedTime: candidate.estimatedMinutes }
      : {}),
    ...(candidate.startTime?.trim() ? { startTime: candidate.startTime } : {}),
    ...(candidate.endTime?.trim() ? { endTime: candidate.endTime } : {}),
    ...(candidate.quadrant ? { quadrant: candidate.quadrant } : {}),
    ...(candidate.scene ? { scene: candidate.scene } : {}),
    ...(candidate.color?.trim() ? { color: candidate.color } : {}),
    ...(candidate.status ? { status: candidate.status } : {}),
    isDailyPlan: candidate.isDailyPlan === true,
    // 2026-11-10 G3 立项①：周期候选经本地词法换算后随提案透传（task.create 合同已支持）。
    ...(candidate.recurring
      ? {
        dateMode: 'recurring' as const,
        recurringRule: {
          frequency: candidate.recurring.frequency,
          interval: candidate.recurring.interval,
          ...(candidate.recurring.byDay?.length ? { byDay: candidate.recurring.byDay } : {}),
        },
      }
      : {}),
    ...(candidate.recurringPhrase ? { recurringPhrase: candidate.recurringPhrase } : {}),
    // 2026-11-11 R2：有限区间候选（「11月12日到15日」「连续四天」）随提案透传，
    // 执行层据此落 dateMode:'range' + 起止日期，避免多天任务退化成单日。
    ...(candidate.dateRange
      ? {
        dateMode: 'range' as const,
        startDate: candidate.dateRange.startDate,
        endDate: candidate.dateRange.endDate,
      }
      : {}),
    ...(candidate.dateRangePhrase ? { dateRangePhrase: candidate.dateRangePhrase } : {}),
  },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [],
  createdAt: new Date().toISOString(),
  status: 'pending',
});

export const buildChatClarificationStatusByQuestionId = (
  chatClarifications: AIClarificationState[],
): ChatClarificationStatusByQuestionId => {
  const table: Record<string, { status: 'pending' | 'answered'; answerLabel?: string }> = {};
  for (const state of chatClarifications) {
    if (state.status === 'pending') {
      table[state.question.id] = { status: 'pending' };
      continue;
    }
    if (state.status !== 'answered') {
      continue;
    }
    const optionLabels = (state.selectedOptionIds ?? [])
      .map((optionId) => state.question.options
        .find((option) => option.id === optionId)?.label)
      .filter((label): label is string => Boolean(label));
    table[state.question.id] = {
      status: 'answered',
      answerLabel: optionLabels.length > 0
        ? optionLabels.join('、')
        : (state.freeformAnswer ?? '').trim() || undefined,
    };
  }
  return table;
};

export const buildChatHistoryEntries = (
  messages: AIChatMessage[],
): AIFreeformChatHistoryEntry[] =>
  messages
    .filter((message) => (
      message.status === 'complete'
      && message.contextExcluded !== true
      && !message.id.startsWith('ai-chat-optimistic:')
      && (message.text ?? '').trim().length > 0
    ))
    .slice(-MAX_CHAT_HISTORY_ENTRIES)
    .map((message) => ({
      role: message.role === 'user' ? 'user' as const : 'assistant' as const,
      content: (message.text ?? '').trim(),
      // 包3 G7 跨天对话：历史带创建日期，提示词据此标注日期支撑隔天指代理解。
      ...(message.createdAt ? { createdAt: message.createdAt } : {}),
    }));

export const buildMergedExecutionHistoryItems = (
  autoActionHistory: AIAssistantAutoActionExecutionHistoryItem[],
  chatExecutions: AIActionExecution[],
  persistedChatExecutions: AIActionExecution[],
): MergedChatExecutionHistoryItem[] => {
  const merged = new Map<string, MergedChatExecutionHistoryItem>();
  autoActionHistory.forEach((item) => {
    merged.set(item.id, item);
  });
  const fromExecution = (execution: AIActionExecution): MergedChatExecutionHistoryItem => ({
    id: execution.id,
    kind: resolveExecutionHistoryKind(execution.commandName),
    label: execution.failureMessage?.trim()
      ? `${execution.resultSummary}（失败：${toUserFriendlyErrorMessage(execution.failureMessage, '操作未能完成')}）`
      : execution.resultSummary,
    executedAt: execution.executedAt,
    mode: execution.executor === 'auto' ? 'auto-execute' : 'confirm-required',
    source: 'chat',
    ...(execution.undoneAt ? { undoneAt: execution.undoneAt } : {}),
    ...(execution.undoAvailable ? { undoAvailable: true } : {}),
  });
  chatExecutions.forEach((execution) => {
    if (!merged.has(execution.id)) {
      merged.set(execution.id, fromExecution(execution));
    }
  });
  persistedChatExecutions.forEach((execution) => {
    if (!merged.has(execution.id)) {
      merged.set(execution.id, fromExecution(execution));
    }
  });
  return [...merged.values()].sort((left, right) => right.executedAt.localeCompare(left.executedAt));
};

const objectIdentityIds = new WeakMap<object, number>();
let nextObjectIdentityId = 1;

export const getObjectIdentityId = (value: object): number => {
  const existing = objectIdentityIds.get(value);
  if (existing !== undefined) {
    return existing;
  }
  const next = nextObjectIdentityId++;
  objectIdentityIds.set(value, next);
  return next;
};
