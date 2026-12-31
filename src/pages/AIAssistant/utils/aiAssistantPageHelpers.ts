import type { ChatClarificationStatusByQuestionId } from '../../../components/AIAssistant/chatCards';
import { EVIDENCE_SOURCE_TYPE_LABELS } from '../../../components/AIAssistant/chatCardUtils';
import {
  clearLocalAIAssistantDraft,
  getLocalAIAssistantDraftScopeKey,
  readLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../../../services/aiAssistantDraftStorage';
import {
  normalizeAIReasoningEffort,
  normalizeAIReplyLength,
} from '../../../shared/ai/modelRuntimeSettings';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import { WELCOME_QUICK_TASK_MODES } from '../../../shared/ai/quickTaskModes';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantLaunchIntent,
  AIActionExecution,
  AIChatMessage,
  AIChatSession,
  AIClarificationState,
  AIModelRuntimeSettings,
} from '../../../types/ai';
import { formatIsoDateLocal } from '../../../utils/dateFormatting';
import { resolveLogicalDate } from '../../../utils/logicalDate';

export { EVIDENCE_SOURCE_TYPE_LABELS };

/** 自由对话携带的近期会话历史上限（保留 20 轮对话，交由主进程 contextHygiene 按 token 智能压缩）。 */
export const MAX_CHAT_HISTORY_ENTRIES = 40;

export interface AIAssistantUndoableAgentAction {
  id: string;
  kind: 'agent-undo-token';
  label: string;
  executionId: string;
  toolName: string;
  undoToken: string;
  executedAt: string;
}

export interface MergedChatExecutionHistoryItem {
  id: string;
  label: string;
  executedAt: string;
  mode: 'auto-execute' | 'confirm-required';
  undoneAt?: string;
  undoAvailable?: boolean;
}

export type WorkingDraftSnapshot = Pick<
  AIAssistantLocalDraftSnapshot,
  | 'input'
  | 'chatComposerText'
  | 'chatInspectorOpen'
  | 'chatInspectorSelection'
>;

export interface ChatPersistTurnBundle {
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  executions?: AIActionExecution[];
  clarifications?: AIClarificationState[];
  session?: AIChatSession | null;
}

// 草稿留存合同保留旧字段形状（兼容已存草稿），页面侧恒写入空值、恢复时忽略。
export const EMPTY_CLARIFICATION_THREAD_DRAFT = {
  baseInput: '',
  followUps: [] as string[],
};

export const EMPTY_CLARIFICATION_SELECTION_DRAFT: Record<string, string[]> = {};

export const RECALL_INPUT_PLACEHOLDER = '例如：高数复习、睡眠、鸡胸肉…';

/** 对话输入区快捷指令（模块常量：派生自单一真源，引用稳定）。 */
export const CHAT_COMPOSER_QUICK_PHRASES: string[] = WELCOME_QUICK_TASK_MODES.map(
  (mode) => mode.label,
);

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

export const hasMeaningfulComposerText = (
  composerText?: string | null,
  entryContext?: AIAssistantEntryContext | null,
): boolean => {
  const baseline = resolveEntryDraftBaseline(entryContext);
  const normalized = normalizeDraftText(composerText);
  return Boolean(normalized && !(baseline && normalized === baseline.text));
};

export const hasMeaningfulWorkingDraftContent = (
  draft: Partial<WorkingDraftSnapshot>,
  entryContext?: AIAssistantEntryContext | null,
): boolean =>
  hasMeaningfulComposerText(draft.chatComposerText ?? draft.input, entryContext);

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
 * 计算动态欢迎页的昼夜时段与工作日/周末缓存键：
 * 精确匹配 `getTimeAwareWelcomeConfig` 的 5 个时段边界（05/12/14/18/22）与周末判定。
 */
export const getCircadianWelcomeKey = (
  now: Date = new Date(),
  dayStartHour = 0,
): string => {
  const logicalDate = resolveLogicalDate(now, dayStartHour);
  const effectiveDate = logicalDate.isValid() ? logicalDate : null;
  const year = effectiveDate ? effectiveDate.year() : now.getFullYear();
  const month = String((effectiveDate ? effectiveDate.month() : now.getMonth()) + 1).padStart(2, '0');
  const day = String(effectiveDate ? effectiveDate.date() : now.getDate()).padStart(2, '0');
  const weekday = effectiveDate ? effectiveDate.day() : now.getDay();
  const isWeekend = weekday === 0 || weekday === 6 ? 1 : 0;
  const hour = now.getHours();
  let band: 'morning' | 'midday' | 'afternoon' | 'evening' | 'night';
  if (hour >= 5 && hour < 12) {
    band = 'morning';
  } else if (hour >= 12 && hour < 14) {
    band = 'midday';
  } else if (hour >= 14 && hour < 18) {
    band = 'afternoon';
  } else if (hour >= 18 && hour < 22) {
    band = 'evening';
  } else {
    band = 'night';
  }
  return `${year}-${month}-${day}-${isWeekend}-${band}`;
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
    start: formatIsoDateLocal(start),
    end: formatIsoDateLocal(end),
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
  knowledgeBase: false,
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

// 本地兜底失败轮次：assistantMessageId / userMessageId 传入时复用既有正式消息 id，
// 失败消息原地替换占位（避免重试再次失败时落库产生重复用户消息）；缺省仍由页面生成。
export const createFailedChatTurn = (
  sessionId: string,
  userText: string,
  failureText: string,
  assistantMessageId?: string,
  userMessageId?: string,
  userCreatedAt?: string,
) => {
  const userMessage = createLocalChatTextMessage(
    sessionId,
    'user',
    userText,
    'complete',
    undefined,
    userMessageId,
  );
  return {
    userMessage: userCreatedAt ? { ...userMessage, createdAt: userCreatedAt } : userMessage,
    assistantMessage: createLocalChatTextMessage(
      sessionId,
      'assistant',
      failureText,
      'failed',
      failureText,
      assistantMessageId,
    ),
  };
};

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
    if (table[state.question.id]?.status === 'pending') {
      continue;
    }
    const optionLabels = (state.selectedOptionIds ?? [])
      .map((optionId) => state.question.options
        .find((option) => option.id === optionId)?.label)
      .filter((label): label is string => Boolean(label));
    const freeform = (state.freeformAnswer ?? '').trim();
    let answerLabel: string | undefined;
    if (optionLabels.length > 0 && freeform) {
      answerLabel = `${optionLabels.join('、')}（补充：${freeform}）`;
    } else if (optionLabels.length > 0) {
      answerLabel = optionLabels.join('、');
    } else {
      answerLabel = freeform || undefined;
    }
    table[state.question.id] = {
      status: 'answered',
      answerLabel,
    };
  }
  return table;
};

export const buildChatHistoryEntries = (
  messages: AIChatMessage[],
): Array<{ role: 'user' | 'assistant'; content: string; createdAt?: string }> =>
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
      ...(message.createdAt ? { createdAt: message.createdAt } : {}),
    }));

export const buildMergedExecutionHistoryItems = (
  chatExecutions: AIActionExecution[],
  persistedChatExecutions: AIActionExecution[],
): MergedChatExecutionHistoryItem[] => {
  const merged = new Map<string, MergedChatExecutionHistoryItem>();
  const fromExecution = (execution: AIActionExecution): MergedChatExecutionHistoryItem => ({
    id: execution.id,
    label: execution.failureMessage?.trim()
      ? `${execution.resultSummary}（失败：${toUserFriendlyErrorMessage(execution.failureMessage, '操作未能完成')}）`
      : execution.resultSummary,
    executedAt: execution.executedAt,
    mode: execution.executor === 'auto' ? 'auto-execute' : 'confirm-required',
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
