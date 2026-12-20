import { aiClientService } from './aiClient';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from './aiAssistantContextPack';
import { buildAIActionProposalsFromUserText, buildTaskUpdateProposalFromCandidate, applyRelativeDateShiftToTaskUpdateCandidates } from './aiActionProposalBuilder';
import { executeAIActionProposal as defaultExecuteAIActionProposal, isAIActionToolUndoable } from './aiActionExecutor';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { buildReflectionLetterProposal } from './reflectionActionBridge';
import {
  resolveReflectionWindow,
  WEEKLY_REFLECTION_COMMAND_TEXT,
} from './reflectionWindow';
import { buildWeeklyReflectionPack, detectReflectionExcludedDomains } from './weeklyReflectionPack';
import { buildAIOperationDigest } from './aiOperationDigest';
import { resolveAIAssistantQuery as defaultResolveAIAssistantQuery } from './aiAssistantQuery';
import { buildAIClarificationStates, buildParseClarificationStates } from './aiClarificationFlow';
import { createEmptyAIAssistantParsePayload } from '../shared/ai/schemas';
import {
  extractTodayWeekdayConflict,
  type AIAssistantTodayWeekdayConflict,
} from '../shared/ai/taskDateResolution';
import { resolveRecallChainDateRange } from '../shared/ai/recallDateRange';
import { formatLocalDateFromIso, formatLogicalDate } from '../utils/logicalDate';
import { buildRecentWellnessDigest } from './wellnessTrends';

const resolveLocalTimeZone = (): string => (
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
);
import type { SaveReflectionLetterInput } from '../commands/reflectionLetters';
import type {
  AIAssistantCitation,
  AIAssistantCoachResponse,
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantParseInput,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIClarificationState,
  AIFreeformChatHistoryEntry,
  AIModelRuntimeSettings,
} from '../types/ai';
import type { DBData } from '../types';
import type { AIChatStreamEvent } from '../types/aiStream';
import { getElectronAPIWithAIStream } from '../types/aiStream';
import type { AIProviderPreset } from '../shared/ai/providerTypes';
import type { AITurnSink } from './aiChat/turnSink';
import type { AITurnContext } from './aiChat/turnContext';
import type { AIChatPendingCandidateRef } from '../types/ai';
import { applyPendingCandidateFieldCarryOver } from './aiChat/pendingCandidateCarryOver';
import { describeRecordDensity, summarizeRecordDensity } from './recordDensity';
import { collectAIAssistantNotesEvidence } from './aiAssistantNotesEvidence';
import {
  ORDINAL_TARGET_REFERENCE_PATTERN,
  ORDINAL_MODIFY_INTENT_PATTERN,
  VAGUE_NEW_TASK_TITLE_PATTERN,
} from './aiChat/intentVocabulary';
import { collectDatePhraseMatches } from '../shared/ai/datePhraseLexicon';
import { locateCandidateClauseText } from '../shared/ai/taskDateResolution';
import type { AIRecallAnswerEvidenceItem } from '../types/ai';
import type { AIAssistantNoteEvidenceInput } from '../types/ai';

export interface RunAIChatTurnInput {
  sessionId: string;
  text: string;
  entry: AIAssistantEntryContext;
  snapshot: DBData;
  provider: {
    providerPreset: AIProviderPreset;
    baseUrl?: string;
    model?: string;
    enableStreaming?: boolean;
  };
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  activeDate: string;
  weekRange: { start: string; end: string };
  /** 自由对话兜底专用：最近会话历史（user/assistant 文本，页面侧裁剪）。 */
  chatHistory?: AIFreeformChatHistoryEntry[];
  /** 会话级候选池（P4-S3/S4）：上一轮未确认候选——提示词注入 + 空字段确定性沿用。 */
  recentCandidates?: AIChatPendingCandidateRef[];
  /**
   * 会话上次活跃日期（包3 G7 跨天对话）：与会话实体 activeDate 同源（每回合落库
   * 更新）。与 activeDate 不同时提示词渲染「会话隔了几天」，供相对日期词重解释。
   */
  sessionLastActiveDate?: string;
  /** 周复盘分支专用：外发确认弹层的用户选择（日记摘要是否随发）。 */
  reflectionOptions?: {
    includeJournalExcerpts: boolean;
  };
  /**
   * 联网搜索本地摘要外发授权（会话级）：页面从已回答的外搜确认澄清读取注入。
   * 提供时跳过确认澄清直接搜索；'allow-local-context' 表示允许携带本地摘要。
   */
  webSearchConsent?: 'query-only' | 'allow-local-context';
  /** 流式轮次关联 id：存在时 provider 增量经 aiClient 订阅转发给 onDelta，并支持主进程真取消。 */
  runId?: string;
  /** 本轮是否已被用户手动停止；命中时在各异步返回点与写库前立即短路。 */
  isCancelled?: () => boolean;
  /** 流式事件出口（正文/思考增量与过程状态）。缺省走整段语义。 */
  onDelta?: (event: AIChatStreamEvent) => void;
  /**
   * 正式 assistant 消息 id 预指定（2026-11-15）：流式占位消息与正式消息共用同一
   * id，轮次收口时原地替换不重挂载——时间线展开/收起状态得以保留。缺省仍由
   * 编排器生成（评测路径与旧调用方零变化）。
   */
  assistantMessageId?: string;
  /**
   * 笔记证据直传（2026-11-17 F4）：调用方（页面/评测）已取回时直接复用，跳过
   * 回合入口的 notesAPI 收集；缺省回合入口异步收集一次（接口缺失降级为空）。
   */
  notesEvidence?: AIAssistantNoteEvidenceInput[];
  /** 会话多轮运行时上下文（第 4 批 M5）：由页面经 deriveTurnContext 注入；缺省保持单轮兼容语义。 */
  turnContext?: AITurnContext;
  nowIso?: string;
}

export interface RunAIChatTurnResult {
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  clarifications: AIClarificationState[];
  /** 周复盘分支产物：信件落库输入（持久化由页面完成后继续）。 */
  reflectionLetter?: SaveReflectionLetterInput;
  /** 阶段 3（R3）：本轮命中的路由 id（M5 多轮视野输入侧，additive 字段）。 */
  routeId?: AIRouteId;
  /** 本回合因用户主动停止而短路收口（不落业务写入）。 */
  cancelled?: boolean;
}

export interface AIWebSearchResult {
  answer: string;
  citations: AIAssistantCitation[];
  /**
   * 搜索执行状态（对齐 aiWebSearch 服务的 RunAIWebSearchResult.status）。
   * 缺省视为已搜索（向后兼容旧调用方）；非 'searched' 一律按服务不可用如实提示。
   */
  status?: 'disabled' | 'requires-consent' | 'unavailable' | 'searched' | 'cancelled';
}

export interface AIChatOrchestratorDeps {
  parseInput?: (input: AIAssistantParseInput) => Promise<AIAssistantParseResult>;
  coach?: typeof aiClientService.runCoach;
  freeformChat?: typeof aiClientService.runFreeformChat;
  collectNotesEvidence?: typeof collectAIAssistantNotesEvidence;
  recallAnswer?: typeof aiClientService.runRecallAnswer;
  runReflection?: typeof aiClientService.runReflection;
  buildContextPack?: typeof buildAIAssistantContextPack;
  searchContextPack?: typeof searchAIAssistantContextPack;
  buildActionProposals?: typeof buildAIActionProposalsFromUserText;
  executeAIActionProposal?: typeof defaultExecuteAIActionProposal;
  resolveQuery?: typeof defaultResolveAIAssistantQuery;
  buildClarificationStates?: typeof buildAIClarificationStates;
  buildReflectionPack?: typeof buildWeeklyReflectionPack;
  runAIWebSearch?: (input: {
    query: string;
    sendLocalContext: boolean;
    runId?: string;
  }) => Promise<AIWebSearchResult>;
  /**
   * 阶段 1 回合事务收口（根治 H1）：可选持久化出口——每条执行/提案产生即落库，
   * 执行记录最先落盘；落库失败不抛穿业务链（转 sink 内部失败清单供页面反馈重试）。
   * 不注入时行为与现状完全一致；评测路径（run-eval.mjs 直调默认实例）永不装配，
   * 本出口的保障由 turnSink 单测承担。
   */
  turnSink?: AITurnSink;
  createId?: () => string;
}

export interface AIChatOrchestrator {
  runAIChatTurn: (input: RunAIChatTurnInput) => Promise<RunAIChatTurnResult>;
}

const getNowIso = (input: RunAIChatTurnInput): string =>
  input.nowIso ?? new Date().toISOString();

const createDefaultId = (): string =>
  `ai-chat:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const createUserMessage = (
  input: RunAIChatTurnInput,
  createId: () => string,
): AIChatMessage => ({
  id: createId(),
  sessionId: input.sessionId,
  role: 'user',
  createdAt: getNowIso(input),
  text: input.text,
  blocks: [
    {
      kind: 'text',
      text: input.text,
    },
  ],
  status: 'complete',
});

const createAssistantMessage = (
  input: RunAIChatTurnInput,
  createId: () => string,
  blocks: AIChatBlock[],
  status: AIChatMessage['status'] = 'complete',
  errorMessage?: string,
): AIChatMessage => ({
  id: input.assistantMessageId ?? createId(),
  sessionId: input.sessionId,
  role: 'assistant',
  createdAt: getNowIso(input),
  text: blocks.find((block) => block.kind === 'text')?.text,
  blocks,
  status,
  ...(errorMessage ? { errorMessage } : {}),
});

// 阶段 3（R1/R2）：九路由词表与门谓词收编至词表单一拥有者（intentVocabulary）
// 与显式顺序路由模块（aiIntentRouting）——本文件不再内联任何路由正则，
// runAIChatTurn 的判定顺序与 AI_ROUTE_ORDER 一致（顺序断言单测锁定）。
import {
  buildFollowupHonestAnswer,
  buildFollowupRewrittenQuery,
  extractFollowupTimeWord,
  inheritFollowupTopic,
  isAdviceQuestion,
  isEmotionalSupportRequest,
  isFutureFollowupAnchor,
  isRecallQuestion,
  isShortFollowupQuestion,
  isWeeklyReflectionRequest,
  isWritingRequest,
  matchesExternalSearch,
  mentionsLocalRecords,
  shouldContinuePreviousIntent,
} from './aiIntentRouting';
import type { AIRouteId } from './aiIntentRouting';

// 周复盘/写作/倾诉的门谓词已迁至 aiIntentRouting（词表单一拥有者取词）；
// 此处仅保留「周复盘快捷指令」与周复盘门谓词的确定性导出（快捷指令/周历入口合同）。
export { isWeeklyReflectionRequest, WEEKLY_REFLECTION_COMMAND_TEXT };

// 外搜确认澄清的固定 id：页面回答闭环（重发原查询）与会话级授权读取按此定位。
export const WEB_SEARCH_CONSENT_CLARIFICATION_ID = 'clarification-web-search-consent';

// 泛指目标守卫（2026-11-17 口语化探索轮 CV13）：capture 更新候选的 targetHint
// 只有指代词、没有任何内容词时本地无从匹配目标。精确形列表（含内容词的短语如
// 「数据库的东西」刻意不收，防误伤 A07 类表述），命中即剥除候选并转澄清。
const VAGUE_TARGET_HINT_PATTERN =
  /^(?:(?:上次|之前|刚刚)(?:说的?)?(?:那[个件])?(?:任务|东西|事情|事儿|活儿?)?|(?:那[个件]?|这[个件]?|它)(?:任务|东西|事情|事儿|活儿?)?|(?:任务|东西|事情|事儿|活儿?))$/u;

const VAGUE_TARGET_CLARIFICATION_QUESTION = '你想调整哪个任务？说一下任务名字，我帮你处理。';

// 草稿与结构化候选去重复（2026-11-18 观察项 CV27/CV38）：「同一信息只归一处」
// 提示词条目被模型绕过时的确定性防线——已产饮食候选时草稿逐行剔除提及候选名
// 的行、已产睡眠候选时剔除时点叙述行；剔除后只剩标题/空行则整稿置空
// （hasMeaningfulCandidates 对空文本草稿本就视为无意义）。感受与事实混写一行时
// 该行整体剔除，宁可少记不重复。
// 2026-11-18 大段混杂轮扩展（CB01 改述绕过 + 习惯/专注/任务完成行缺口）：
// 饮食候选补餐次词面（「吃了早餐」可绕过候选名「包子、粥」的匹配）、
// 习惯打卡候选按标题二字滑窗、专注候选按 专注/图书馆/自习 行剥除、
// 完成态任务更新按 targetHint 二字滑窗。
const DIET_MEAL_DRAFT_PATTERNS: Partial<Record<string, RegExp>> = {
  breakfast: /早餐|早饭|早上吃/u,
  lunch: /午餐|午饭|中饭|中午吃/u,
  dinner: /晚餐|晚饭|晚上吃/u,
};

const collectTwoCharWindows = (value: string): string[] => {
  const windows: string[] = [];
  for (let index = 0; index + 2 <= value.length; index += 1) {
    windows.push(value.slice(index, index + 2));
  }
  return windows;
};

const stripDraftLinesDuplicatingStructuredFacts = (
  payload: AIAssistantParsePayload,
): void => {
  const draft = payload.dailySummaryDraft;
  if (!draft?.appendText?.trim()) {
    return;
  }
  const factTokens: string[] = [];
  const factPatterns: RegExp[] = [];
  for (const candidate of payload.dietCandidates) {
    const name = candidate.name?.trim() ?? '';
    if (name.length >= 2) {
      factTokens.push(...name
        .split('、')
        .map((part) => part.trim())
        .filter((part) => part.length >= 2));
    }
    const mealPattern = candidate.mealType
      ? DIET_MEAL_DRAFT_PATTERNS[candidate.mealType]
      : undefined;
    if (mealPattern) {
      factPatterns.push(mealPattern);
    }
  }
  for (const candidate of payload.habitRecordCandidates) {
    const title = candidate.habitTargetHint?.trim() ?? '';
    if (title.length >= 2) {
      factTokens.push(...collectTwoCharWindows(title));
    }
  }
  for (const candidate of payload.taskUpdates) {
    if (candidate.status !== 'completed') {
      continue;
    }
    const hint = candidate.targetHint?.trim() ?? '';
    if (hint.length >= 2) {
      factTokens.push(...collectTwoCharWindows(hint));
    }
  }
  const sleepRelated = payload.sleepCandidate !== null;
  const focusRelated = payload.focusCandidates.length > 0;
  if (factTokens.length === 0 && factPatterns.length === 0 && !sleepRelated && !focusRelated) {
    return;
  }
  const keptLines = draft.appendText.split('\n').filter((line) => {
    const lower = line.toLocaleLowerCase();
    if (factTokens.some((token) => lower.includes(token.toLocaleLowerCase()))) {
      return false;
    }
    if (factPatterns.some((pattern) => pattern.test(line))) {
      return false;
    }
    if (sleepRelated && /入睡|起床|睡眠|睡了/u.test(line)) {
      return false;
    }
    if (focusRelated && /专注|图书馆|自习/u.test(line)) {
      return false;
    }
    return true;
  });
  const kept = keptLines.join('\n');
  // 只剩标题/空行视为无有效内容（光杆标题不产生有意义的追加文本），整稿置空。
  const hasContent = kept.split('\n').some((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return false;
    }
    return trimmed.replace(/^[-*]\s*/u, '').length > 0;
  });
  payload.dailySummaryDraft = {
    ...draft,
    appendText: hasContent ? kept : '',
  };
};

// mixed-block 并行 capture 触发器（2026-11-18 大段混杂轮 CB02/03/07/VB02）：
// 情绪/建议通道回复照旧生成，长混杂段额外并行跑一次录入解析附加候选卡。
// 触发条件刻意收窄：长度阈值 + 记录信号词面——纯长问句/纯倾诉不触发（CB07
// 「扒拉了口炒饭」这类无记录动词的混段靠餐时段词兜住）。
const MIXED_BLOCK_LENGTH_THRESHOLD = 24;
const MIXED_BLOCK_RECORD_SIGNAL_PATTERN =
  /[0-9一二两三四五六七八九十]+[^，。；？！?！\s]{0,4}(?:块|元|毛|分钟|小时|公里|里|个|杯|瓶|碗|毫升|斤)|吃了|喝了|花了|背了|跑了|打卡|专注了|记一下|补(?:记|卡)|(?:早|中|晚)(?:上|餐|饭|午)|宵夜|午休/u;

const shouldRunParallelCapture = (text: string): boolean =>
  text.trim().length >= MIXED_BLOCK_LENGTH_THRESHOLD
  && MIXED_BLOCK_RECORD_SIGNAL_PATTERN.test(text);

const VAGUE_NEW_TASK_CLARIFICATION_QUESTION =
  '你想新建的具体任务是什么？说一下名字，我帮你记下来。';

// 专注候选闲耗守卫词面（CB02）：闲耗信号与专注证据信号分表——同段出现专注
// 证据词时闲耗词不触发剥除（「摸鱼一上午，下午专注了俩小时」仍保留）。
const FOCUS_SLACK_SIGNAL_PATTERN = /刷手机|刷视频|瘫|躺|摸鱼|闲逛|发呆|无聊|打游戏/u;
const FOCUS_EVIDENCE_SIGNAL_PATTERN = /专注|自习|图书馆|番茄钟/u;

const ORDINAL_TARGET_CLARIFICATION_QUESTION =
  '你指的是哪个任务？从最近的候选里选一个，或直接说任务名字。';

// 空泛修改 status 猜测守卫（2026-11-18 修改指令探索轮 FM-M3，MU09）：带 status
// 值的更新候选，其子句文本（标题锚定，复用 taskDateResolution 子句口径）须命中
// 状态线索词面（完成/取消/放弃/搁置全词族）才保留——「高数作业那条更新一下」
// 此前被模型猜成 status=completed（确认制兜底，但应澄清而非猜危险字段）。
// 子句未命中时回退整句判定（标题不在原文的候选，保守方向宁可误留）。
const STATUS_CHANGE_CUE_PATTERN =
  /完成|完了|搞定|拿下|收工|做完|干完|交了|交掉|取消|放弃|黄了|吹了|泡汤|告吹|搁置|放一放|缓缓|暂停|标记|不干|先不/u;
const EMPTY_UPDATE_CLARIFICATION_QUESTION =
  '你想更新这项任务的什么？说一下要改的内容（比如改到哪天、几点、预计多久）。';

// 序数指代空池澄清（2026-11-18 修改指令探索轮 FM-M6，MU16）：池内任务不足时
// 模型常产循环选项澄清（「第一个/第二个/第三个」——选了等于回到原点）；改为
// 基于快照真实任务列表的合成澄清（按计划日期升序、带日期标注、上限 6 个）。
const ORDINAL_SNAPSHOT_CLARIFICATION_QUESTION =
  '序号的顺序我猜不准——你指的是下面哪个任务？也可以直接说任务名字。';
const ORDINAL_SNAPSHOT_OPTION_LIMIT = 6;

// 疑问分句判定（日期锚兜底的语句过滤）：带问号或疑问词的分句里的日期锚词
// 不参与兜底——「对了明儿有啥安排啊？」的「明儿」属于查询，不能污染同段
// 今日记录候选的日期（CB05 fix1 回归）。
const QUESTIONISH_CLAUSE_PATTERN =
  /[？?]|(?:啥|什么|怎么|如何|哪[个些天里]|几[点时号]|多少|(?:呢|吗)\s*[？?！!]*$)/u;

// 当日型候选的类型信号词（日期锚兜底的分句类型化，CB07 fix2 回归）：
// 「昨晚」锚必须与睡眠信号同分句才允许补睡眠候选日期——否则过去锚会错配给
// 同段无日期词的其他当日记录（「中午扒拉了口炒饭」被昨晚锚填成昨天）。
const TYPED_RECORD_CLAUSE_PATTERNS: Array<{ type: 'sleep' | 'diet' | 'water' | 'habit' | 'focus'; pattern: RegExp }> = [
  { type: 'sleep', pattern: /睡|床|醒|失眠/u },
  { type: 'diet', pattern: /吃|餐|宵夜|早饭|中饭|午饭|晚饭/u },
  { type: 'water', pattern: /喝|水|杯|瓶|毫升/u },
  { type: 'habit', pattern: /打卡|跑|背|锻炼|运动|健身/u },
  { type: 'focus', pattern: /专注|自习|图书馆|番茄钟/u },
];

// 候选日期锚词兜底（2026-11-18 大段混杂轮 VB07）：模型在「昨晚睡得还行」类
// 输入上漏填候选 date 时，确认会落到默认今天=错日。只统计非疑问分句（fix1
// 回归修正），并且——
// · 新建任务只在锚词指向今天/未来时补 planDate（「明儿要交报告」漏填补明天
//   正确；过去日期的新建任务有既有「过去日期提示」警告链路，不在此抢填）；
// · 当日型候选（饮食/饮水/睡眠/习惯/专注）默认今天本就正确，唯一错法是
//   「实际记的是昨天」——只在「同一分句含该类型信号词 + 过去日期锚词」时补
//   （fix2 回归修正），且该类型可补的锚词日期去重后恰有一个。
const fillCandidateDatesFromTextAnchors = (
  parsed: AIAssistantParsePayload,
  text: string,
  activeDate: string,
): AIAssistantParsePayload => {
  const statementClauses = text
    .split(/[\n。？！?！；]/)
    .filter((clause) => clause.trim() && !QUESTIONISH_CLAUSE_PATTERN.test(clause));

  // 新建任务：今天/未来侧锚词补空 planDate。
  const taskAnchorDates = [
    ...new Set(statementClauses
      .flatMap((clause) => collectDatePhraseMatches(clause, activeDate))
      .map((match) => match.date)
      .filter((date) => date >= activeDate)),
  ];
  const fillTasks = taskAnchorDates.length === 1 ? taskAnchorDates[0] : null;

  // 当日型候选：分句类型化 + 过去侧锚词。
  const typedPastDates = new Map<string, Set<string>>();
  for (const clause of statementClauses) {
    const clauseMatches = collectDatePhraseMatches(clause, activeDate)
      .map((match) => match.date)
      .filter((date) => date < activeDate);
    if (clauseMatches.length === 0) {
      continue;
    }
    for (const { type, pattern } of TYPED_RECORD_CLAUSE_PATTERNS) {
      if (!pattern.test(clause)) {
        continue;
      }
      const dates = typedPastDates.get(type) ?? new Set<string>();
      for (const date of clauseMatches) {
        dates.add(date);
      }
      typedPastDates.set(type, dates);
    }
  }
  const typedDate = (type: string): string | null => {
    const dates = typedPastDates.get(type);
    return dates && dates.size === 1 ? [...dates][0] : null;
  };
  const sleepDate = typedDate('sleep');
  const dietDate = typedDate('diet');
  const waterDate = typedDate('water');
  const habitDate = typedDate('habit');
  const focusDate = typedDate('focus');

  return {
    ...parsed,
    ...(fillTasks ? {
      tasks: parsed.tasks.map((task) => (task.planDate ? task : { ...task, planDate: fillTasks })),
    } : {}),
    ...(dietDate ? {
      dietCandidates: parsed.dietCandidates.map((candidate) => (!candidate.date
        ? { ...candidate, date: dietDate }
        : candidate)),
    } : {}),
    ...(habitDate ? {
      habitRecordCandidates: parsed.habitRecordCandidates.map((candidate) => (!candidate.date
        ? { ...candidate, date: habitDate }
        : candidate)),
    } : {}),
    ...(focusDate ? {
      focusCandidates: parsed.focusCandidates.map((candidate) => (!candidate.date
        ? { ...candidate, date: focusDate }
        : candidate)),
    } : {}),
    ...(waterDate && parsed.waterCandidate && !parsed.waterCandidate.date
      ? { waterCandidate: { ...parsed.waterCandidate, date: waterDate } }
      : {}),
    ...(sleepDate && parsed.sleepCandidate && !parsed.sleepCandidate.date
      ? { sleepCandidate: { ...parsed.sleepCandidate, date: sleepDate } }
      : {}),
  };
};

const createConsentClarification = (originTurnText: string): AIClarificationState => ({
  id: WEB_SEARCH_CONSENT_CLARIFICATION_ID,
  kind: 'freeform-followup',
  question: {
    id: 'web-search-consent',
    question: '需要把本地记录摘要发给外部搜索前，请先确认。',
    selectionMode: 'single',
    options: [
      {
        id: 'send-query-only',
        label: '只发送问题',
        contextAppend: 'send-query-only',
      },
      {
        id: 'allow-local-context',
        label: '允许带摘要',
        contextAppend: 'allow-local-context',
      },
    ],
  },
  relatedProposalIds: [],
  relatedCandidatePaths: [],
  status: 'pending',
  allowFreeform: true,
  // 外搜确认闭环：记录发起轮次的原始输入，回答选项后页面据此自动重发原查询。
  originTurnText,
});

// R43（拍板口径：星期矛盾必须澄清才算过）：用户声称「今天周X」与当前日期
// 矛盾时在 capture 出口注入确定性澄清，不替用户择日落账；候选/草稿保持
// 按真实今天产出，等用户在澄清里改选。
const createTodayWeekdayConflictStates = (
  conflict: AIAssistantTodayWeekdayConflict,
): AIClarificationState[] => [
  {
    id: 'clarification-today-weekday-conflict',
    kind: 'field-missing',
    question: {
      id: 'capture-today-weekday-conflict',
      question: `你提到今天是${conflict.claimedWeekdayLabel}，但今天实际是${conflict.actualWeekdayLabel}（${conflict.anchorDate}）。要按哪天记录？`,
      selectionMode: 'single',
      options: [
        {
          id: 'use-actual-today',
          label: `按今天（${conflict.actualWeekdayLabel}，${conflict.anchorDate}）记录`,
          contextAppend: 'use-actual-today',
        },
        {
          id: 'use-claimed-recent',
          label: `按最近一个${conflict.claimedWeekdayLabel}（${conflict.claimedRecentDate}）记录`,
          contextAppend: 'use-claimed-recent',
        },
        {
          id: 'skip-this-time',
          label: '先不记录',
          contextAppend: 'skip-this-time',
        },
      ],
    },
    relatedProposalIds: [],
    relatedCandidatePaths: [],
    status: 'pending',
    allowFreeform: true,
  },
];

// 问题文本同时提到「今天/按哪天」类锚词与星期词才算 parse 已就星期出澄清；
// 旧口径对问题 JSON 全量匹配 /周|星期|礼拜/，任何含「周」字的无关问题
// （如「这周要重复几次？」）都会吞掉矛盾澄清，旁路 R43 必须澄清的拍板。
const TODAY_REFERENCE_PATTERN = /今天|今日|当前日期|按哪天/u;
const WEEKDAY_WORD_PATTERN = /周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天]/u;
const questionClarifiesTodayWeekday = (questionText: string): boolean =>
  TODAY_REFERENCE_PATTERN.test(questionText) && WEEKDAY_WORD_PATTERN.test(questionText);

const createParseInput = (
  input: RunAIChatTurnInput,
): AIAssistantParseInput => ({
  providerPreset: input.provider.providerPreset,
  baseUrl: input.provider.baseUrl,
  model: input.provider.model ?? input.runtimeSettings.model,
  enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
  reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
  input: input.text,
  // 多轮指代消解（MT02）：历史随载荷进主进程提示词，只在理解上下文时使用。
  chatHistory: input.chatHistory?.slice(-6),
  // 会话级候选池（P4-S3）：最多注入 8 条，每条摘要 ≤200 字（渲染侧再截断）。
  ...(input.recentCandidates && input.recentCandidates.length > 0
    ? { recentCandidates: input.recentCandidates.slice(-8) }
    : {}),
  context: {
    currentDate: input.activeDate,
    timezone: resolveLocalTimeZone(),
    // 能力#6：对话路径 parse 上下文与每日总结页解析路径对齐
    // （周区间 / 饮水默认目标 / 近期健康摘要），提示词消费面 prompts.ts 同源。
    weekStartDate: input.weekRange.start,
    weekEndDate: input.weekRange.end,
    activeDate: input.activeDate,
    // 包3 G7 跨天对话：会话上次活跃日期（缺省不渲染，评测锚点合同零变化）。
    ...(input.sessionLastActiveDate ? { sessionLastActiveDate: input.sessionLastActiveDate } : {}),
    // settings.diet 为可选节（评测种子 settings:{} 即命中），diet 本身也须可选链，
    // 否则 capture 链路在解析上下文构建处即抛 TypeError。
    dailyWaterGoal: input.snapshot.settings?.diet?.dailyWaterGoal,
    currentPage: input.entry.currentPage,
    sourceLabel: input.entry.sourceLabel,
    sourceIntent: input.entry.initialIntent,
    contextSummary: input.entry.contextSummary,
    // 包3 G9：digest 兜底日期统一用锚点 activeDate（原 getNowIso 为 UTC 切片，
    // 与 activeDate 可分裂；activeDate 恒为合法锚点，兜底仅在其非法时才生效）。
    recentWellnessDigest: buildRecentWellnessDigest(
      input.snapshot,
      input.activeDate,
      input.activeDate,
    ),
  },
});

// coach 候选意图门槛（C11/C12 双防线的编排器半边）：仅当用户请求本身带
// 建/改任务语义时才把 coach 候选转化为候选卡；纯建议/咨询/分析只保留 suggestions。
// 「安排」排除疑问语气（「怎么/如何/怎样/咋安排」是咨询，C23），「帮我安排」仍命中。
const COACH_CANDIDATE_INTENT_PATTERN =
  /新建|建个|加个|创建|修改|调整|改期|(?<![么何样咋])安排/u;

const createCandidatePayloadFromCoach = (
  coachResult: AIAssistantCoachResponse,
  userText: string,
): AIAssistantParsePayload | null => {
  if (!coachResult.ok) {
    return null;
  }

  if (!COACH_CANDIDATE_INTENT_PATTERN.test(userText)) {
    return null;
  }

  const hasCandidates = coachResult.coached.taskCandidates.length > 0
    || coachResult.coached.taskUpdates.length > 0
    || coachResult.coached.memoryDrafts.length > 0;

  if (!hasCandidates) {
    return null;
  }

  return {
    ...createEmptyAIAssistantParsePayload(),
    tasks: coachResult.coached.taskCandidates,
    taskUpdates: coachResult.coached.taskUpdates,
    memoryDrafts: coachResult.coached.memoryDrafts,
  };
};

const toClarificationBlock = (
  clarifications: AIClarificationState[],
): AIChatBlock => ({
  kind: 'clarification',
  questions: clarifications.map((state) => state.question),
});

/** 思考块字符上限：防止单轮超长思考文本随消息持久化撑爆本地存储。 */
const MAX_THINKING_BLOCK_CHARS = 8000;
/** 超长截断尾注：渲染层（ChatMessageList ThinkingContent）消费同一常量做独立弱化行呈现。 */
export const THINKING_TRUNCATION_SUFFIX = '\n\n……（思考内容过长，已截断）';

/**
 * 把 provider 捕获的思考文本转成 thinking 块；无思考内容时返回 null，
 * 消息与现状一致（时间线不出现空步骤）。thinking 块一律放 blocks 首位，
 * 保证时间线顺序为 思考过程 → 分析摘要 → 查看内容 → 调用工具。
 */
const toThinkingBlock = (reasoning?: string): AIChatBlock | null => {
  const trimmed = reasoning?.trim();
  if (!trimmed) {
    return null;
  }

  return {
    kind: 'thinking',
    text: trimmed.length > MAX_THINKING_BLOCK_CHARS
      ? trimmed.slice(0, MAX_THINKING_BLOCK_CHARS) + THINKING_TRUNCATION_SUFFIX
      : trimmed,
  };
};

// 包2 G4（capture 提示层）：新建任务候选的 planDate 指向锚点之前时生成警告文案。
// 补记合法，不阻断确认；锚点非法时不提示。
const buildPastDateTaskWarnings = (
  tasks: ReadonlyArray<{ planDate?: string }>,
  activeDate: string,
): string[] => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(activeDate)) {
    return [];
  }
  const pastDates = tasks
    .map((task) => task.planDate?.trim() ?? '')
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date < activeDate)
    .sort();
  if (pastDates.length === 0) {
    return [];
  }
  return [
    `有 ${pastDates.length} 条任务的日期在过去（最早 ${pastDates[0]}）。如是有意补记可直接确认，否则请在候选卡中修改日期。`,
  ];
};

// 2026-11-10 S6 去重守卫（展示层）：habitCandidates 与现有未删除未归档习惯同名时
// 生成可见警告——确认时确认层守卫（confirmHabitCandidate）不会重复创建，供确认前
// 自行改名或撤回。同名判定与命令侧 normalizeHabitTitleForDedupe 同口径。
const normalizeHabitTitleForDuplicateWarning = (value: string): string =>
  value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase();

const buildDuplicateHabitWarnings = (
  habitCandidates: ReadonlyArray<{ title: string }>,
  habits: ReadonlyArray<{ title: string; archived?: boolean; deletedAt?: string | null }>,
): string[] => {
  const activeHabits = habits.filter((habit) => !habit.deletedAt && !habit.archived);
  const duplicates = habitCandidates.filter((candidate) => (
    activeHabits.some((habit) => (
      normalizeHabitTitleForDuplicateWarning(habit.title)
      === normalizeHabitTitleForDuplicateWarning(candidate.title)
    ))
  ));
  if (duplicates.length === 0) {
    return [];
  }
  const titles = [...new Set(duplicates.map((candidate) => candidate.title.trim()))]
    .map((title) => `「${title}」`)
    .join('、');
  return [
    `已存在同名习惯（${titles}），确认创建时不会重复新建；如想打卡请说打卡，如想调整频率请说改频率。`,
  ];
};

// 2026-11-18 观察项跟进（CV26）：新建任务候选与既有未删除任务标题相等或互为包含
// （≥2 字，如「开班会」⊃「班会」）且 planDate 均为 ISO 且相同时生成可见警告——
// 可能是同一事项，确认前可改说修改或取消新建。只提示不阻断、不自动转换（转换
// 可能误判）；短语日期不判（与 buildPastDateTaskWarnings 同口径）。
const buildDuplicateTaskWarnings = (
  tasks: ReadonlyArray<{ title?: string | null; planDate?: string | null }>,
  existingTasks: ReadonlyArray<{ title: string; planDate?: string | null; deletedAt?: string | null }>,
): string[] => {
  const activeTasks = existingTasks.filter((task) => !task.deletedAt);
  const messages: string[] = [];
  const seen = new Set<string>();
  for (const candidate of tasks) {
    const candidateTitle = candidate.title?.trim() ?? '';
    const candidateDate = candidate.planDate?.trim() ?? '';
    if (!candidateTitle || !/^\d{4}-\d{2}-\d{2}$/.test(candidateDate)) {
      continue;
    }
    const hit = activeTasks.find((task) => {
      if ((task.planDate ?? '').trim() !== candidateDate) {
        return false;
      }
      const candidateLower = candidateTitle.toLocaleLowerCase();
      const existingLower = task.title.trim().toLocaleLowerCase();
      if (candidateLower === existingLower) {
        return true;
      }
      if (candidateLower.length < 2 || existingLower.length < 2) {
        return false;
      }
      return candidateLower.includes(existingLower) || existingLower.includes(candidateLower);
    });
    if (hit) {
      const key = `${candidateTitle}|${candidateDate}|${hit.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        messages.push(`已存在同日（${candidateDate}）的「${hit.title}」任务，新建的「${candidateTitle}」可能是同一事项；如想调整已有任务请说修改，确认前也可在候选卡中取消这条新建。`);
      }
    }
  }
  return messages.slice(0, 5);
};

const createFailureResult = (
  input: RunAIChatTurnInput,
  createId: () => string,
  error: unknown,
): RunAIChatTurnResult => {
  const message = error instanceof Error ? error.message : 'AI 助手处理失败';
  const userMessage = createUserMessage(input, createId);
  return {
    userMessage,
    assistantMessage: createAssistantMessage(
      input,
      createId,
      [{ kind: 'warning', warnings: [message] }],
      'failed',
      message,
    ),
    proposals: [],
    executions: [],
    clarifications: [],
  };
};

/** 只要存在 runId 即透传给 aiClient（非流式同样需要 runId 支撑主进程取消）。 */
const resolveStreamOptions = (
  input: Pick<RunAIChatTurnInput, 'runId' | 'onDelta'>,
): { runId: string; onDelta?: (event: AIChatStreamEvent) => void } | undefined => {
  if (!input.runId) {
    return undefined;
  }
  return input.onDelta
    ? { runId: input.runId, onDelta: input.onDelta }
    : { runId: input.runId };
};

/**
 * 结构化链路（coach/capture parse/reflection）的流式订阅包装（流式#3）：
 * 这些链路的原始响应是 JSON 协议载荷，text-delta 逐字上屏会在正文区生长原始 JSON。
 * 过滤后仅 reasoning/status 事件进流（思考渐进披露保持），整段结果完成后仍由
 * 现有格式化分支整体上屏；freeform 链路（正文即最终答复）保持不过滤。
 */
const createStructuredStreamOptions = (
  input: Pick<RunAIChatTurnInput, 'runId' | 'onDelta'>,
): { runId: string; onDelta?: (event: AIChatStreamEvent) => void } | undefined => {
  if (!input.runId) {
    return undefined;
  }
  if (!input.onDelta) {
    return { runId: input.runId };
  }
  const upstreamOnDelta = input.onDelta;
  return {
    runId: input.runId,
    onDelta: (event: AIChatStreamEvent) => {
      if (event.kind === 'text-delta') {
        return;
      }
      upstreamOnDelta(event);
    },
  };
};

export const createAIChatOrchestrator = (
  deps: AIChatOrchestratorDeps = {},
): AIChatOrchestrator => {
  const parseInput = deps.parseInput ?? aiClientService.parseInput;
  const coach = deps.coach ?? aiClientService.runCoach;
  const freeformChat = deps.freeformChat ?? aiClientService.runFreeformChat;
  const collectNotesEvidence = deps.collectNotesEvidence ?? collectAIAssistantNotesEvidence;
  const recallAnswerClient = deps.recallAnswer ?? aiClientService.runRecallAnswer;
  const runReflection = deps.runReflection ?? aiClientService.runReflection;
  const buildContextPack = deps.buildContextPack ?? buildAIAssistantContextPack;
  const searchContextPack = deps.searchContextPack ?? searchAIAssistantContextPack;
  const buildActionProposals =
    deps.buildActionProposals ?? buildAIActionProposalsFromUserText;
  const executeAIActionProposal =
    deps.executeAIActionProposal ?? defaultExecuteAIActionProposal;
  const resolveQuery = deps.resolveQuery ?? defaultResolveAIAssistantQuery;
  const buildClarifications =
    deps.buildClarificationStates ?? buildAIClarificationStates;
  const buildReflectionPack = deps.buildReflectionPack ?? buildWeeklyReflectionPack;
  const createId = deps.createId ?? createDefaultId;

  const isTurnCancelled = (input: RunAIChatTurnInput): boolean =>
    input.isCancelled?.() === true;

  const createCancelledResult = (input: RunAIChatTurnInput): RunAIChatTurnResult => ({
    userMessage: createUserMessage(input, createId),
    assistantMessage: createAssistantMessage(
      input,
      createId,
      [],
      'complete',
    ),
    proposals: [],
    executions: [],
    clarifications: [],
    cancelled: true,
  });

  const complete = (
    input: RunAIChatTurnInput,
    blocks: AIChatBlock[],
    extras: {
      proposals?: AIActionProposal[];
      executions?: AIActionExecution[];
      clarifications?: AIClarificationState[];
      reflectionLetter?: SaveReflectionLetterInput;
    } = {},
  ): RunAIChatTurnResult => ({
    userMessage: createUserMessage(input, createId),
    assistantMessage: createAssistantMessage(input, createId, blocks),
    proposals: extras.proposals ?? [],
    executions: extras.executions ?? [],
    clarifications: extras.clarifications ?? [],
    ...(extras.reflectionLetter ? { reflectionLetter: extras.reflectionLetter } : {}),
  });

  /** 阶段 3（R3）：回合路由归属标注——additive 字段，消费方（页面构造下一轮
   * turnContext 的 lastIntent）缺席时零影响。 */
  const withRoute = (routeId: AIRouteId, result: RunAIChatTurnResult): RunAIChatTurnResult => ({
    ...result,
    routeId,
  });

  /** 阶段 1：提案产生即经 turnSink 落库（best-effort，失败由 sink 记账；
   * 与执行同款防御性兜底——sink 实现异常不得掀翻回合语义）。 */
  const recordProposalsViaSink = async (
    input: RunAIChatTurnInput,
    proposals: AIActionProposal[],
  ): Promise<void> => {
    for (const proposal of proposals) {
      if (isTurnCancelled(input)) {
        return;
      }
      try {
        await deps.turnSink?.recordProposal(proposal);
      } catch {
        // sink 合同为「不抛穿」；此处兜底防御实现异常。
      }
    }
  };

  /**
   * 自动执行低风险提案。写入失败不掀翻整轮：失败原因以警告呈现，提案保留
   * 供手动确认（评测种子与真实库 id 不一致等环境差异也会走到这里，行为与
   * 真实用户「目标已被删除」一致）。失败提案的 executionMode 同步降级为
   * confirm，让数据状态与「已保留提案供你手动确认」承诺一致（侧边栏#1 数据半边）。
   */
  const executeAutoProposals = async (
    input: RunAIChatTurnInput,
    proposals: AIActionProposal[],
  ): Promise<{
    executions: AIActionExecution[];
    failureWarnings: string[];
    proposals: AIActionProposal[];
  }> => {
    const executions: AIActionExecution[] = [];
    const failureWarnings: string[] = [];
    const failedProposalIds = new Set<string>();
    for (const proposal of proposals) {
      if (isTurnCancelled(input)) {
        break;
      }
      if (proposal.executionMode !== 'auto') {
        continue;
      }

      try {
        const result = await executeAIActionProposal({
          proposal,
          activeDate: input.activeDate,
          weekRange: input.weekRange,
          executor: 'auto',
          nowIso: getNowIso(input),
        });
        executions.push(result.execution);
        // 阶段 1（根治 H1）：执行凭据产生即落库，执行记录最先落盘——
        // 中途崩溃/收尾失败时「做了什么、怎么撤销」不再丢失。
        // turnSink 合同为「不抛穿」（失败在 sink 内记账）；此处防御性兜底，
        // sink 实现异常不得被下方 catch 误判为「自动执行失败」。
        try {
          await deps.turnSink?.recordExecution(result.execution);
        } catch {
          // sink 异常吞掉：业务写入已成功，回合语义不受影响。
        }
      } catch (error) {
        failedProposalIds.add(proposal.id);
        failureWarnings.push(
          `「${proposal.title}」自动执行失败：${error instanceof Error ? error.message : '未知原因'}，已保留提案供你手动确认。`,
        );
      }
    }

    const effectiveProposals = failedProposalIds.size > 0
      ? proposals.map((proposal) => (
        failedProposalIds.has(proposal.id) && proposal.executionMode === 'auto'
          ? { ...proposal, executionMode: 'confirm' as const }
          : proposal
      ))
      : proposals;

    return { executions, failureWarnings, proposals: effectiveProposals };
  };

  const handleExternalSearch = async (
    input: RunAIChatTurnInput,
    cue: 'strong' | 'weak',
  ): Promise<RunAIChatTurnResult | null> => {
    if (!matchesExternalSearch(input.text, cue)) {
      return null;
    }

    if (!input.toolState.webSearch) {
      return complete(input, [
        {
          kind: 'text',
          text: '联网搜索未开启，我先不会调用外部搜索。',
        },
      ]);
    }

    // 已有会话级授权（用户此前回答过确认澄清）时跳过询问直接搜索，
    // 授权值决定是否携带本地摘要；否则先出确认澄清，等用户回答。
    if (
      input.toolState.localRecords
      && mentionsLocalRecords(input.text)
      && !input.webSearchConsent
    ) {
      const clarification = createConsentClarification(input.text);
      return complete(input, [
        {
          kind: 'text',
          text: '这次请求可能需要把本地记录摘要发给外部搜索，我会先等你确认。',
        },
        toClarificationBlock([clarification]),
      ], {
        clarifications: [clarification],
      });
    }

    const searchStartedAt = getNowIso(input);
    const result = await deps.runAIWebSearch?.({
      query: input.text,
      sendLocalContext: input.webSearchConsent === 'allow-local-context',
      ...(input.runId ? { runId: input.runId } : {}),
    });
    if (isTurnCancelled(input) || result?.status === 'cancelled') {
      return createCancelledResult(input);
    }
    const searchFinishedAt = getNowIso(input);

    const searched = Boolean(result)
      && (result?.status === undefined || result?.status === 'searched');
    if (!searched || !result) {
      return complete(input, [
        {
          kind: 'text',
          text: '联网搜索还没有就绪（未开启联网搜索或未配置搜索服务），我暂时查不了外部信息。'
            + '可以在「用户选项 → AI 助手 → 联网搜索」里开启并配置后再试，或者直接问我不需要联网的问题。',
        },
      ]);
    }

    const citations = normalizeWebSearchCitations(result.citations ?? []);
    return complete(input, [
      {
        kind: 'tool-call',
        toolCalls: [{
          id: createId(),
          toolName: '联网搜索',
          status: 'succeeded',
          startedAt: searchStartedAt,
          finishedAt: searchFinishedAt,
          argumentSummary: input.text,
          resultSummary: `${citations.length} 条来源`,
          externalDataUsed: true,
        }],
      },
      {
        kind: 'text',
        text: result.answer,
      },
      {
        kind: 'citations',
        citations,
      },
    ]);
  };

  const handleActionProposals = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult | null> => {
    const proposals = buildActionProposals({
      text: input.text,
      sessionId: input.sessionId,
      messageId: 'assistant-message-pending',
      activeDate: input.activeDate,
      weekRange: input.weekRange,
      tasks: input.snapshot.tasks,
      journals: input.snapshot.journals,
      weeklyReviews: input.snapshot.weeklyReviews,
      sleepRecords: input.snapshot.sleepRecords,
      dietRecords: input.snapshot.dietRecords,
      waterRecords: input.snapshot.waterRecords,
      habits: input.snapshot.habits,
      focusLogs: input.snapshot.focusLogs,
      courses: input.snapshot.courses,
      nowIso: getNowIso(input),
      createId,
    });

    if (proposals.length === 0) {
      return null;
    }

    const blockedProposals = proposals.filter((proposal) =>
      proposal.riskLevel === 'blocked' || proposal.executionMode === 'blocked');
    if (blockedProposals.length === proposals.length) {
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      await recordProposalsViaSink(input, proposals);
      return complete(input, [
        {
          kind: 'warning',
          warnings: blockedProposals.map((proposal) => proposal.summary),
        },
      ], {
        proposals,
      });
    }

    const clarifications = buildClarifications({ proposals });
    if (clarifications.length > 0) {
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      await recordProposalsViaSink(input, proposals);
      // 话术按澄清类型区分：risk-confirm（高风险/删除类）没有「多个目标」，
      // 统一说「多个可能目标」会答非所问。
      const hasRiskConfirm = clarifications.some((state) => state.kind === 'risk-confirm');
      return complete(input, [
        {
          kind: 'text',
          text: hasRiskConfirm
            ? '其中有些操作风险较高，我不会直接执行，先确认一下你想怎么处理。'
            : '我找到多个可能目标，需要你先确认。',
        },
        toClarificationBlock(clarifications),
      ], {
        proposals,
        clarifications,
      });
    }

    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    const { executions, failureWarnings, proposals: effectiveProposals } =
      await executeAutoProposals(input, proposals);
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    await recordProposalsViaSink(input, effectiveProposals);

    const blocks: AIChatBlock[] = [
      {
        kind: 'text',
        text: executions.length > 0
          ? '我已准备好这次修改，并完成了低风险可撤销动作。'
          : '我已整理出需要你确认的操作。',
      },
    ];
    if (failureWarnings.length > 0) {
      blocks.push({
        kind: 'warning',
        warnings: failureWarnings,
      });
    }
    blocks.push({
      kind: 'action-proposal',
      proposalIds: effectiveProposals.map((proposal) => proposal.id),
    });

    if (executions.length > 0) {
      blocks.push({
        kind: 'execution-status',
        executionIds: executions.map((execution) => execution.id),
      });
    }

    return complete(input, blocks, {
      proposals: effectiveProposals,
      executions,
    });
  };

  const handleAdvice = async (
    input: RunAIChatTurnInput,
    notesEvidence: AIAssistantNoteEvidenceInput[] = [],
  ): Promise<RunAIChatTurnResult> => {
    const contextPack = buildContextPack(input.snapshot, {
      source: input.entry.source,
      activeDate: input.activeDate,
      notes: notesEvidence,
    });
    const recallResult = searchContextPack(contextPack, input.text);
    // 今日饮水确定性快照（C20）：证据行按 sourceType 末位优先级参与 top-16 截断，
    // 当日绝对量可能被挤出提示词；context 行固定携带，保证引用口径稳定。
    const todayWaterRecord = input.snapshot.waterRecords
      .find((record) => record.date === input.activeDate && !record.deletedAt);
    const todayWater = todayWaterRecord
      ? {
        recordedMl: todayWaterRecord.intakes
          .filter((intake) => !intake.deletedAt)
          .reduce((sum, intake) => sum + intake.amount, 0),
        goalMl: todayWaterRecord.goal ?? null,
      }
      : undefined;
    // 今日专注/睡眠确定性快照（C23）：与今日饮水同款——证据行按 sourceType
    // 优先级参与 top-16 截断，分析文本可能退引趋势卡/周回顾；context 行固定
    // 携带当日绝对量。口径与 DailySummary 一致（record.date === activeDate）。
    const todayFocusLogs = input.snapshot.focusLogs
      .filter((log) => log.date === input.activeDate && !log.deletedAt);
    const todayFocus = todayFocusLogs.length > 0
      ? {
        totalMinutes: todayFocusLogs.reduce((sum, log) => sum + log.duration, 0),
        sessionCount: todayFocusLogs.length,
      }
      : undefined;
    const todaySleepRecord = input.snapshot.sleepRecords
      .find((record) => record.date === input.activeDate && !record.deletedAt);
    const todaySleep = todaySleepRecord
      ? {
        bedTime: todaySleepRecord.bedTime,
        wakeTime: todaySleepRecord.wakeTime,
        durationMinutes: todaySleepRecord.duration,
        quality: todaySleepRecord.quality ?? null,
      }
      : undefined;
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    const coachHistory = (input.chatHistory ?? [])
      .filter((entry) => (
        (entry.role === 'user' || entry.role === 'assistant')
        && (entry as { contextExcluded?: unknown }).contextExcluded !== true
        && typeof entry.content === 'string'
        && entry.content.trim().length > 0
      ))
      .slice(-6)
      .map((entry) => ({
        role: entry.role,
        content: entry.content.trim(),
      }));
    const coachResult = await coach({
      providerPreset: input.provider.providerPreset,
      baseUrl: input.provider.baseUrl,
      model: input.provider.model ?? input.runtimeSettings.model,
      enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
      reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
      input: input.text,
      ...(coachHistory.length > 0 ? { history: coachHistory } : {}),
      context: {
        currentDate: input.activeDate,
        timezone: resolveLocalTimeZone(),
        currentPage: input.entry.currentPage,
        sourceLabel: input.entry.sourceLabel,
        sourceIntent: input.entry.initialIntent,
        contextSummary: contextPack.summary,
        ...(todayWater ? { todayWater } : {}),
        ...(todayFocus ? { todayFocus } : {}),
        ...(todaySleep ? { todaySleep } : {}),
      },
      contextPack,
    }, createStructuredStreamOptions(input));

    if (isTurnCancelled(input) || (!coachResult.ok && coachResult.error.code === 'cancelled')) {
      return createCancelledResult(input);
    }

    const adviceThinkingBlock = toThinkingBlock(coachResult.reasoning);
    const blocks: AIChatBlock[] = [
      ...(adviceThinkingBlock ? [adviceThinkingBlock] : []),
      {
        kind: 'text',
        text: coachResult.ok
          ? coachResult.coached.summary
          : coachResult.message,
      },
      {
        kind: 'analysis-summary',
        title: '建议摘要',
        summary: coachResult.ok
          ? coachResult.coached.suggestions.join('；') || coachResult.coached.summary
          : '建议生成失败',
      },
      {
        kind: 'citations',
        citations: recallResult.citations,
      },
    ];

    const candidatePayload = createCandidatePayloadFromCoach(coachResult, input.text);
    if (candidatePayload) {
      blocks.push({
        kind: 'candidate-set',
        payload: candidatePayload,
      });
    }

    return complete(input, blocks);
  };

  const handleRecall = async (
    input: RunAIChatTurnInput,
    notesEvidence: AIAssistantNoteEvidenceInput[] = [],
  ): Promise<RunAIChatTurnResult> => {
    const contextPack = buildContextPack(input.snapshot, {
      source: input.entry.source,
      activeDate: input.activeDate,
      notes: notesEvidence,
    });
    // 「上上周/上周(周X)/上个月/9月12日/三天前」等锚定词经组合解析器解析成
    // 周区间/自然月/过去单日区间，交给检索层只引用区间内证据；无锚点词时
    // 保持既有全库检索（2026-11-17 历史材料读取轮 FM1/FM8）。
    const dateRange = resolveRecallChainDateRange(input.text, input.activeDate);
    const recallResult = searchContextPack(
      contextPack,
      input.text,
      ...(dateRange ? [{ dateRange }] : []),
    );

    // 模板保底答案（FM2）：命中证据由模型组织成自然回答（F3），调用失败或空
    // 回复时退回既有模板回答——引用清单始终确定性生成，防编造依据链不变。
    const fallbackBlocks: AIChatBlock[] = [
      {
        kind: 'text',
        text: recallResult.answer,
      },
      {
        kind: 'citations',
        citations: recallResult.citations,
      },
    ];

    if (recallResult.matchedEvidence.length === 0) {
      return complete(input, fallbackBlocks);
    }

    const evidenceItems: AIRecallAnswerEvidenceItem[] = recallResult.matchedEvidence
      .map((item) => ({
        sourceType: item.sourceType,
        label: item.title,
        date: item.date,
        excerpt: item.excerpt,
        summary: item.summary,
      }));

    try {
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      const answerResult = await recallAnswerClient({
        providerPreset: input.provider.providerPreset,
        baseUrl: input.provider.baseUrl,
        model: input.provider.model ?? input.runtimeSettings.model,
        enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
        reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
        input: input.text,
        evidence: evidenceItems,
        ...(dateRange
          ? { rangeLabel: `${dateRange.label}（${dateRange.start} 至 ${dateRange.end}）` }
          : {}),
        history: input.chatHistory ?? [],
      }, resolveStreamOptions(input));

      if (isTurnCancelled(input) || (!answerResult.ok && answerResult.error.code === 'cancelled')) {
        return createCancelledResult(input);
      }

      const replyText = answerResult.ok ? answerResult.replyText.trim() : '';
      if (!replyText) {
        return complete(input, fallbackBlocks);
      }

      return complete(input, [
        ...(toThinkingBlock(answerResult.ok ? answerResult.reasoning : undefined)
          ? [toThinkingBlock(answerResult.ok ? answerResult.reasoning : undefined)!]
          : []),
        {
          kind: 'text',
          text: replyText,
        },
        {
          kind: 'citations',
          citations: recallResult.citations,
        },
      ]);
    } catch {
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      return complete(input, fallbackBlocks);
    }
  };

  /**
   * 短追问继承（2026-11-17 2.1.41 修复 B，RM63 治本）：「明天呢」「那昨天呢」
   * 类短追问继承上一轮直答的主题重写成完整问句走既有直答；任一层落空（非短
   * 追问/无历史/主题不识别/重写探测不中）放行 capture 原流程。未来词 × 当日型
   * 主题直接确定性诚实回答——模型不再参与从上一轮数据外推新日期（编造源）。
   */
  const FOLLOWUP_PRESENT_DAY_TOPIC_GUARD = (topic: string): boolean =>
    topic === 'sleep' || topic === 'diet' || topic === 'spend'
    || topic === 'habit' || topic === 'focus' || topic === 'day';

  const handleFollowupInherit = async (
    input: RunAIChatTurnInput,
    notesEvidence: AIAssistantNoteEvidenceInput[] = [],
  ): Promise<RunAIChatTurnResult | null> => {
    if (!isShortFollowupQuestion(input.text)) {
      return null;
    }
    const lastAssistantText = [...(input.chatHistory ?? [])]
      .reverse()
      .find((entry) => entry.role === 'assistant')
      ?.content;
    const topic = lastAssistantText ? inheritFollowupTopic(lastAssistantText) : null;
    if (!topic) {
      return null;
    }
    const timeWord = extractFollowupTimeWord(input.text);
    if (!timeWord) {
      return null;
    }

    // 未来日期 × 当日型主题（睡眠/饮食/花销/打卡/专注/当日）：还没有记录可答，
    // 确定性话术直出，不进模型。
    if (isFutureFollowupAnchor(timeWord) && FOLLOWUP_PRESENT_DAY_TOPIC_GUARD(topic)) {
      return withRoute('followup-inherit', complete(input, [
        { kind: 'text', text: buildFollowupHonestAnswer(timeWord, topic) },
      ]));
    }

    const rewritten = buildFollowupRewrittenQuery(timeWord, topic);
    if (!rewritten) {
      return null;
    }
    const queryResult = resolveQuery({
      text: rewritten,
      snapshot: input.snapshot,
      activeDate: input.activeDate,
    });
    if (queryResult) {
      return withRoute('followup-inherit', complete(input, [
        { kind: 'text', text: queryResult.answer },
      ]));
    }
    // 重写问句是回看问法（「上上周我做了什么」）时交回回看路由（带区间召回），
    // 不落兜底自由聊天——RM61 串周的最后一段路径。
    if (isRecallQuestion(rewritten)) {
      const recallResult = await handleRecall(input, notesEvidence);
      return recallResult.cancelled ? recallResult : withRoute('recall', recallResult);
    }
    return null;
  };

  /**
   * R7：本地记录密度摘要。用户问「最近记录得多不多 / 哪天记的最多」时把按日聚合
   * 结果随上下文注入，freeform 才能引用真实日期与条数——此前这类开放问法只能
   * 得到「我看不到你的本地记录数据」。只在命中记录类意图时注入，避免每轮加 token。
   */
  const RECORD_DENSITY_CONTEXT_INTENT_PATTERN =
    /记录|日记|打卡|日志|写得|记的|多不多|多少天|哪天|哪一天|最近.{0,4}多/u;

  const buildRecordDensityContextSuffix = (
    input: RunAIChatTurnInput,
  ): string | undefined => {
    if (!RECORD_DENSITY_CONTEXT_INTENT_PATTERN.test(input.text)) {
      return undefined;
    }
    const density = summarizeRecordDensity(input.snapshot, { activeDate: input.activeDate });
    return `本地记录摘要（应用实时统计，可直接引用）：\n${describeRecordDensity(density)}`;
  };

  const runFreeformChatTurn = async (
    input: RunAIChatTurnInput,
    options?: { contextSummarySuffix?: string },
  ): Promise<{ text: string; reasoning?: string; cancelled?: boolean } | null> => {
    if (isTurnCancelled(input)) {
      return { text: '', cancelled: true };
    }
    try {
      const result = await freeformChat({
        providerPreset: input.provider.providerPreset,
        baseUrl: input.provider.baseUrl,
        model: input.provider.model ?? input.runtimeSettings.model,
        enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
        reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
        input: input.text,
        history: input.chatHistory ?? [],
        context: {
          currentDate: input.activeDate,
          timezone: resolveLocalTimeZone(),
          currentPage: input.entry.currentPage,
          sourceLabel: input.entry.sourceLabel,
          contextSummary: [
            input.entry.contextSummary,
            buildRecordDensityContextSuffix(input),
            options?.contextSummarySuffix,
          ]
            .filter((part): part is string => Boolean(part?.trim()))
            .join('\n'),
        },
      }, resolveStreamOptions(input));

      if (isTurnCancelled(input) || (!result.ok && result.error.code === 'cancelled')) {
        return { text: '', cancelled: true };
      }

      const replyText = result.ok ? result.replyText.trim() : '';
      if (!replyText) {
        // 失败/空回复不再一律吞掉思考（2026-11-15）：失败结果已保留 reasoning 时
        // 以空正文带出，供调用方失败分支在诚实提示上方展示思考过程。
        const failureReasoning = result.ok ? undefined : result.reasoning?.trim() || undefined;
        return failureReasoning ? { text: '', reasoning: failureReasoning } : null;
      }

      return {
        text: replyText,
        ...(result.reasoning?.trim() ? { reasoning: result.reasoning.trim() } : {}),
      };
    } catch {
      if (isTurnCancelled(input)) {
        return { text: '', cancelled: true };
      }
      return null;
    }
  };

  /**
   * 候选载荷里是否存在值得展示确认卡的真实内容（澄清文案与空壳草稿不算）。
   * 例外：空文本但显式携带 showInLibrary=false 的草稿是 visibility-only 确认语义，保留候选卡。
   */
  const hasMeaningfulCandidates = (payload: AIAssistantParsePayload): boolean => {
    const dailySummaryDraft = payload.dailySummaryDraft;
    const hasMeaningfulDailySummaryDraft = Boolean(dailySummaryDraft?.appendText.trim())
      || dailySummaryDraft?.showInLibrary === false;

    return payload.tasks.length > 0
      || payload.taskUpdates.length > 0
      || (payload.projectProgressCandidates?.length ?? 0) > 0
      || payload.focusCandidates.length > 0
      || payload.dietCandidates.length > 0
      || payload.habitRecordCandidates.length > 0
      || payload.habitCandidates.length > 0
      || (payload.memoryDrafts?.length ?? 0) > 0
      || payload.sleepCandidate !== null
      || payload.waterCandidate !== null
      || hasMeaningfulDailySummaryDraft
      || Boolean(payload.weeklyReviewDraft?.contentAppend?.trim())
      || Boolean(payload.weeklyReviewDraft?.nextWeekPlanAppend?.trim());
  };

  // capture 共享解析（2026-11-18 大段混杂轮）：handleCapture 与 mixed-block
  // 并行附加（attachMixedBlockCapture）共用同一解析与守卫管线，保证两条路径
  // 行为一致。
  const runCaptureParse = async (
    input: RunAIChatTurnInput,
  ): Promise<AIAssistantParseResult> =>
    parseInput(createParseInput(input), createStructuredStreamOptions(input));

  // capture 层确定性守卫与兜底管线（按序）：
  // 1) 泛指 targetHint 守卫（CV13）→ 2) 泛指新建 title 守卫（CB/VB）→
  // 3) 序数指代守卫（VB04）→ 4) 草稿剥离（CV27/CV38 + 大段混杂扩展）→
  // 5) 候选日期锚词兜底（VB07）。
  const applyCaptureGuards = (input: RunAIChatTurnInput, result: AIAssistantParseResult): void => {
    // 1) 泛指目标守卫（CV13）：剥除只有指代词的更新候选，并把追问并入澄清流
    // （两条既有出口自动承接：无其余候选走澄清分支文案；有其余候选走候选卡
    // 附带澄清块；dock 状态由 buildParseClarificationStates 统一生成）。
    const vagueHintUpdates = result.parsed.taskUpdates.filter((candidate) =>
      !candidate.selectedTaskId
      && Boolean(candidate.targetHint?.trim())
      && VAGUE_TARGET_HINT_PATTERN.test(candidate.targetHint.trim()));
    if (vagueHintUpdates.length > 0) {
      result.parsed = {
        ...result.parsed,
        taskUpdates: result.parsed.taskUpdates.filter(
          (candidate) => !vagueHintUpdates.includes(candidate),
        ),
        clarificationQuestions: [
          ...result.parsed.clarificationQuestions,
          {
            id: `clarify-vague-target-${createId()}`,
            question: VAGUE_TARGET_CLARIFICATION_QUESTION,
            selectionMode: 'single',
            options: [],
          },
        ],
      };
    }

    // 2) 泛指新建任务 title 守卫（2026-11-18 大段混杂轮 VB01/VB06）：指代壳直接
    // 变新建候选且模型常配编造时间（基线「整理那个东西」→20:00），确认即落库
    // 垃圾。剥除并转澄清；含内容词的候选（「弄答辩的东西」）不受影响。
    const vagueTitleTasks = result.parsed.tasks.filter((task) =>
      Boolean(task.title?.trim())
      && VAGUE_NEW_TASK_TITLE_PATTERN.test(task.title.trim()));
    if (vagueTitleTasks.length > 0) {
      result.parsed = {
        ...result.parsed,
        tasks: result.parsed.tasks.filter((task) => !vagueTitleTasks.includes(task)),
        clarificationQuestions: [
          ...result.parsed.clarificationQuestions,
          {
            id: `clarify-vague-new-task-${createId()}`,
            question: VAGUE_NEW_TASK_CLARIFICATION_QUESTION,
            selectionMode: 'single',
            options: [],
          },
        ],
      };
    }

    // 3) 序数指代守卫（2026-11-18 大段混杂轮 VB04）：「把前一个挪到今天」在候选
    // 池多任务时指认不可判（基线把「前一个」错指「看电影」还配编造时间）。池内
    // 任务类候选 ≥2 且输入命中序数词时剥除未显式指名的更新候选，澄清选项列池内
    // 任务标题；池内唯一候选不算模糊（指代唯一确定），不剥。
    const poolTaskTitles = (input.recentCandidates ?? [])
      .filter((ref) => ref.kind === 'tasks')
      .map((ref) => (ref.payload as { title?: unknown } | null)?.title)
      .filter((title): title is string => typeof title === 'string' && title.trim().length > 0);
    const ordinalHintUpdates = poolTaskTitles.length >= 2
      && ORDINAL_TARGET_REFERENCE_PATTERN.test(input.text)
      ? result.parsed.taskUpdates.filter((candidate) => !candidate.selectedTaskId)
      : [];
    if (ordinalHintUpdates.length > 0) {
      result.parsed = {
        ...result.parsed,
        taskUpdates: result.parsed.taskUpdates.filter(
          (candidate) => !ordinalHintUpdates.includes(candidate),
        ),
        clarificationQuestions: [
          ...result.parsed.clarificationQuestions,
          {
            id: `clarify-ordinal-target-${createId()}`,
            question: ORDINAL_TARGET_CLARIFICATION_QUESTION,
            selectionMode: 'single',
            options: poolTaskTitles.map((title, index) => ({
              id: `ordinal-target-${index}`,
              label: title,
              contextAppend: title,
            })),
          },
        ],
      };
    }

    // 3b) 空泛修改 status 猜测守卫（2026-11-18 修改指令探索轮 FM-M3，MU09）：
    // 「高数作业那条更新一下」被模型猜成 status=completed（确认制兜底，但应澄清
    // 而非猜危险字段）。带 status 的更新候选，其子句文本须命中状态线索词面才保留
    // status；子句未命中回退整句判定（标题不在原文时保守方向宁可误留）。剥除后
    // 候选无任何修改字段则整体移除并注入澄清（只注入一次）。
    const statusStrippedUpdates: typeof result.parsed.taskUpdates = [];
    const fieldlessUpdates: typeof result.parsed.taskUpdates = [];
    for (const candidate of result.parsed.taskUpdates) {
      if (candidate.status === undefined || candidate.status === null || candidate.selectedTaskId) {
        continue;
      }
      const ownText = candidate.title?.trim() || candidate.targetHint?.trim() || '';
      const clauseText = locateCandidateClauseText(input.text, ownText);
      const cueText = clauseText || input.text;
      if (STATUS_CHANGE_CUE_PATTERN.test(cueText)) {
        continue;
      }
      statusStrippedUpdates.push(candidate);
      const stripped = { ...candidate, status: undefined };
      const hasOtherChange = Boolean(
        stripped.title?.trim()
        || stripped.description?.trim()
        || stripped.planDate
        || stripped.startTime
        || stripped.endTime
        || stripped.estimatedMinutes !== undefined
        || stripped.color
        || stripped.scene
        || stripped.quadrant,
      );
      if (!hasOtherChange) {
        fieldlessUpdates.push(candidate);
      }
    }
    if (statusStrippedUpdates.length > 0) {
      result.parsed = {
        ...result.parsed,
        taskUpdates: result.parsed.taskUpdates
          .filter((candidate) => !fieldlessUpdates.includes(candidate))
          .map((candidate) => (statusStrippedUpdates.includes(candidate)
            ? { ...candidate, status: undefined }
            : candidate)),
        clarificationQuestions: fieldlessUpdates.length > 0
          ? [
            ...result.parsed.clarificationQuestions,
            {
              id: `clarify-empty-update-${createId()}`,
              question: EMPTY_UPDATE_CLARIFICATION_QUESTION,
              selectionMode: 'single',
              options: [],
            },
          ]
          : result.parsed.clarificationQuestions,
      };
    }

    // 3c) 序数指代空池守卫（2026-11-18 修改指令探索轮 FM-M6，MU16）：池内任务
    // 不足 2 个时无从按池澄清，模型此时常产循环选项澄清（「第一个/第二个/第三
    // 个」——选了等于回到原点）。命中序数 + 修改动作、且存在未指名壳 hint 更新
    // 候选或循环问句时：剥除壳候选、丢弃循环问句，注入基于快照真实任务列表的
    // 合成澄清（按计划日期升序、带日期标注、上限 6 个）。快照无可提供任务时
    // 保持模型原澄清不注入。
    if (ORDINAL_TARGET_REFERENCE_PATTERN.test(input.text) && poolTaskTitles.length < 2) {
      const shellHintUpdates = result.parsed.taskUpdates.filter((candidate) =>
        !candidate.selectedTaskId
        && (!candidate.targetHint?.trim()
          || ORDINAL_TARGET_REFERENCE_PATTERN.test(candidate.targetHint.trim())
          || VAGUE_TARGET_HINT_PATTERN.test(candidate.targetHint.trim())));
      const shellQuestionIds = new Set(
        result.parsed.clarificationQuestions
          .filter((question) => question.options.length > 0
            && question.options.every((option) => ORDINAL_TARGET_REFERENCE_PATTERN.test(option.label)))
          .map((question) => question.id),
      );
      const shouldInjectSnapshotClarify = shellHintUpdates.length > 0
        || (shellQuestionIds.size > 0 && ORDINAL_MODIFY_INTENT_PATTERN.test(input.text));
      if (shouldInjectSnapshotClarify) {
        const snapshotTaskOptions = (input.snapshot?.tasks ?? [])
          .filter((task) => !task.deletedAt && task.status !== 'completed')
          .sort((a, b) => (a.planDate ?? a.startDate ?? '').localeCompare(b.planDate ?? b.startDate ?? ''))
          .slice(0, ORDINAL_SNAPSHOT_OPTION_LIMIT)
          .map((task) => {
            const date = task.planDate ?? task.startDate ?? '';
            return {
              id: `ordinal-snapshot-${task.id}`,
              label: date ? `${task.title}（${date}）` : task.title,
              contextAppend: task.title,
            };
          });
        if (snapshotTaskOptions.length > 0) {
          result.parsed = {
            ...result.parsed,
            taskUpdates: result.parsed.taskUpdates.filter(
              (candidate) => !shellHintUpdates.includes(candidate),
            ),
            clarificationQuestions: [
              ...result.parsed.clarificationQuestions.filter(
                (question) => !shellQuestionIds.has(question.id),
              ),
              {
                id: `clarify-ordinal-snapshot-${createId()}`,
                question: ORDINAL_SNAPSHOT_CLARIFICATION_QUESTION,
                selectionMode: 'single',
                options: snapshotTaskOptions,
              },
            ],
          };
        }
      }
    }

    // 4) 草稿与结构化候选去重复（CV27/CV38 + 大段混杂扩展）：见 strip 函数注释。
    stripDraftLinesDuplicatingStructuredFacts(result.parsed);

    // 5) 候选日期锚词兜底（VB07）：唯一日期锚词补齐空日期候选（防确认默认今天错日）。
    result.parsed = fillCandidateDatesFromTextAnchors(result.parsed, input.text, input.activeDate);

    // 6) 专注候选闲耗守卫（CB02 fix1 回归）：「刷手机/瘫着/摸鱼」类闲耗叙述
    // 不是专注补记；文本含闲耗词且全段无任何专注信号词时剥除专注候选
    // （宁缺勿错）。有专注信号词（专注/自习/图书馆/番茄钟）的段不受影响。
    const focusSlackGuardActive = FOCUS_SLACK_SIGNAL_PATTERN.test(input.text)
      && !FOCUS_EVIDENCE_SIGNAL_PATTERN.test(input.text);
    if (focusSlackGuardActive && result.parsed.focusCandidates.length > 0) {
      result.parsed = { ...result.parsed, focusCandidates: [] };
    }
  };

  const handleCapture = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    const result = await runCaptureParse(input);
    if (isTurnCancelled(input) || (!result.ok && result.error.code === 'cancelled')) {
      return createCancelledResult(input);
    }

    if (!result.ok) {
      // 失败也保留思考（2026-11-15）：结构化失败时用户最需要看到模型想了什么。
      const failureThinkingBlock = toThinkingBlock(result.reasoning);
      return complete(input, [
        ...(failureThinkingBlock ? [failureThinkingBlock] : []),
        {
          kind: 'text',
          text: result.message,
        },
      ]);
    }

    applyCaptureGuards(input, result);

    // 澄清入口统一：capture 解析澄清与动作提案澄清共用 AIClarificationState
    // 模型，随 result.clarifications 返回（生命周期留存由会话层负责）。
    const parseClarificationStates = buildParseClarificationStates(
      result.parsed.clarificationQuestions,
    );

    // 星期矛盾澄清（R43）：「今天周X」与实际不符时必出澄清（拍板口径）；
    // parse 已自行就星期出澄清时去重，避免同题两问。
    const weekdayConflict = extractTodayWeekdayConflict(input.text, input.activeDate);
    const parseAlreadyClarifiesWeekday = result.parsed.clarificationQuestions.some(
      (question) => questionClarifiesTodayWeekday(question.question),
    );
    const weekdayConflictStates = weekdayConflict && !parseAlreadyClarifiesWeekday
      ? createTodayWeekdayConflictStates(weekdayConflict)
      : [];

    if (!hasMeaningfulCandidates(result.parsed)) {
      if (result.parsed.clarificationQuestions.length > 0 || weekdayConflictStates.length > 0) {
        return complete(input, [
          {
            kind: 'text',
            text: weekdayConflictStates.length > 0 && result.parsed.clarificationQuestions.length === 0
              ? '你提到的日期和实际的星期对不上，先确认一下要按哪天记录。'
              : '我需要先确认几个问题，才能整理出可靠的内容。',
          },
          {
            kind: 'clarification',
            questions: [
              ...result.parsed.clarificationQuestions,
              ...weekdayConflictStates.map((state) => state.question),
            ],
          },
        ], {
          clarifications: [...parseClarificationStates, ...weekdayConflictStates],
        });
      }

      // 没有可提取内容时按对话兜底：模型自由回复（带会话历史），
      // 失败再降级为提取阶段的澄清文案，避免“0 条候选”的假成功。
      const freeformTurn = await runFreeformChatTurn(input);
      if (isTurnCancelled(input) || freeformTurn?.cancelled) {
        return createCancelledResult(input);
      }
      if (freeformTurn && freeformTurn.text) {
        const thinkingBlock = toThinkingBlock(freeformTurn.reasoning);
        return complete(input, [
          ...(thinkingBlock ? [thinkingBlock] : []),
          {
            kind: 'text',
            text: freeformTurn.text,
          },
        ]);
      }

      const clarificationText = result.parsed.clarifications
        .map((item) => item.trim())
        .filter(Boolean)
        .join('\n');
      // 兜底失败也带思考（2026-11-15）：优先自由对话失败保留的思考，缺省回退
      // 解析阶段的思考（解析成功但无候选时该思考此前完全不展示）。
      const fallbackThinkingBlock = toThinkingBlock(freeformTurn?.reasoning ?? result.reasoning);
      return complete(input, [
        ...(fallbackThinkingBlock ? [fallbackThinkingBlock] : []),
        {
          kind: 'text',
          text: clarificationText
            || '这轮没有整理出可确认的内容，模型对话也暂时没有回应，可以换个说法或稍后再试。',
        },
      ]);
    }

    const thinkingBlock = toThinkingBlock(result.reasoning);
    const blocks: AIChatBlock[] = [
      ...(thinkingBlock ? [thinkingBlock] : []),
      {
        kind: 'text',
        text: '我已把这段内容整理成候选项，你可以继续确认或编辑。',
      },
    ];
    if (result.parsed.clarificationQuestions.length > 0) {
      blocks.push({
        kind: 'clarification',
        questions: result.parsed.clarificationQuestions,
      });
    }
    if (weekdayConflictStates.length > 0) {
      blocks.push({
        kind: 'clarification',
        questions: weekdayConflictStates.map((state) => state.question),
      });
    }

    // 修改-新建分层（意图分层）：capture 产出的 taskUpdates 候选在本地目标
    // 唯一命中时升级为动作提案（与动作链路同款低风险自动执行 + 撤销语义）；
    // 候选本身保留在载荷里，用户仍可在候选卡编辑或改指认目标。多目标或低于
    // 相关性下限的更新不升级，只保留候选。
    // 「推/延 N 天」本地确定性补全（MT05）先于提案构建：模型看不到本地任务
    // 列表，无法基于任务当前日期计算相对偏移，由本地以任务原日期为基准重算。
    applyRelativeDateShiftToTaskUpdateCandidates({
      candidates: result.parsed.taskUpdates,
      text: input.text,
      tasks: input.snapshot.tasks,
      activeDate: input.activeDate,
    });
    // 会话级候选池（P4-S4）：先相对偏移、后字段沿用——第二轮只改时间/标题时，
    // planDate 等空字段从池中同实体候选确定性补齐，不再依赖提示词软约束。
    // 包3 G8：睡眠/饮水单候选的日期沿用需指代词守卫，透传原始输入。
    result.parsed = applyPendingCandidateFieldCarryOver(
      result.parsed,
      input.recentCandidates ?? [],
      { userText: input.text },
    );
    const updateProposals = result.parsed.taskUpdates
      .map((candidate) => buildTaskUpdateProposalFromCandidate({
        candidate,
        tasks: input.snapshot.tasks,
        sessionId: input.sessionId,
        messageId: 'assistant-message-pending',
        nowIso: getNowIso(input),
        createId,
        activeDate: input.activeDate,
      }))
      .filter((proposal): proposal is AIActionProposal => proposal !== null);

    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    const {
      executions: updateExecutions,
      failureWarnings: updateFailureWarnings,
      proposals: effectiveUpdateProposals,
    } = await executeAutoProposals(input, updateProposals);
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    await recordProposalsViaSink(input, effectiveUpdateProposals);
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }

    if (effectiveUpdateProposals.length > 0) {
      blocks.push({
        kind: 'action-proposal',
        proposalIds: effectiveUpdateProposals.map((proposal) => proposal.id),
      });
    }
    if (updateFailureWarnings.length > 0) {
      blocks.push({
        kind: 'warning',
        warnings: updateFailureWarnings,
      });
    }
    if (updateExecutions.length > 0) {
      blocks.push({
        kind: 'execution-status',
        executionIds: updateExecutions.map((execution) => execution.id),
      });
    }

    // 包2 G4（capture 提示层）：新建任务的日期落在过去时给出可见提示。
    // 补记是合法场景（如「补记上周三交的作业」），因此只提示不阻断确认。
    const pastDateTaskWarnings = buildPastDateTaskWarnings(result.parsed.tasks, input.activeDate);
    if (pastDateTaskWarnings.length > 0) {
      blocks.push({
        kind: 'warning',
        warnings: pastDateTaskWarnings,
      });
    }
    const duplicateHabitWarnings = buildDuplicateHabitWarnings(
      result.parsed.habitCandidates,
      input.snapshot.habits,
    );
    if (duplicateHabitWarnings.length > 0) {
      blocks.push({
        kind: 'warning',
        warnings: duplicateHabitWarnings,
      });
    }

    // 同日疑似重复任务警告（2026-11-18 观察项 CV26）：新建候选与既有任务同日
    // 同名/互含时提示，可能是同一事项（只提示不阻断，确认决策留给用户）。
    const duplicateTaskWarnings = buildDuplicateTaskWarnings(
      result.parsed.tasks,
      input.snapshot.tasks,
    );
    if (duplicateTaskWarnings.length > 0) {
      blocks.push({
        kind: 'warning',
        warnings: duplicateTaskWarnings,
      });
    }

    blocks.push({
      kind: 'candidate-set',
      payload: result.parsed,
    });

    return complete(input, blocks, {
      proposals: effectiveUpdateProposals,
      executions: updateExecutions,
      clarifications: [...parseClarificationStates, ...weekdayConflictStates],
    });
  };

  // mixed-block 并行附加（2026-11-18 大段混杂轮根因 A）：情绪/建议通道回复照旧
  // 生成，长混杂段（长度阈值 + 记录信号词面）并行跑 capture 解析，把候选卡/
  // 澄清附加到同一条回复上——单通道「整段接管」不再吞掉段内记录。幂等守卫：
  // 主通道已带候选卡（coach 候选或 capture 兜底路径）时不再附加，防双卡。
  // 并行路径只产可编辑候选卡，不做提案升级与自动执行（附加语义 additive）。
  const attachMixedBlockCapture = async (
    input: RunAIChatTurnInput,
    routeResult: RunAIChatTurnResult,
  ): Promise<RunAIChatTurnResult> => {
    if (routeResult.cancelled || isTurnCancelled(input)) {
      return routeResult.cancelled ? routeResult : createCancelledResult(input);
    }
    if (!shouldRunParallelCapture(input.text)) {
      return routeResult;
    }
    if (routeResult.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')) {
      return routeResult;
    }
    const extraction = await runCaptureParse(input);
    if (isTurnCancelled(input) || (!extraction.ok && extraction.error.code === 'cancelled')) {
      return createCancelledResult(input);
    }
    if (!extraction.ok) {
      return routeResult;
    }
    applyCaptureGuards(input, extraction);
    if (!hasMeaningfulCandidates(extraction.parsed)) {
      return routeResult;
    }
    const extraBlocks: AIChatBlock[] = [];
    if (extraction.parsed.clarificationQuestions.length > 0) {
      extraBlocks.push({
        kind: 'clarification',
        questions: extraction.parsed.clarificationQuestions,
      });
    }
    extraBlocks.push({
      kind: 'candidate-set',
      payload: extraction.parsed,
    });
    return {
      ...routeResult,
      assistantMessage: {
        ...routeResult.assistantMessage,
        blocks: [...routeResult.assistantMessage.blocks, ...extraBlocks],
      },
      clarifications: [
        ...routeResult.clarifications,
        ...buildParseClarificationStates(extraction.parsed.clarificationQuestions),
      ],
    };
  };

  // 纯情绪倾诉（C19）：直走 freeform 共情对话；freeform 不可用时不伪装共情，
  // 回落 capture 的诚实链路（如实提示/澄清），不产任何写库候选。
  const handleEmotionalSupport = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const supportTurn = await runFreeformChatTurn(input);
    if (isTurnCancelled(input) || supportTurn?.cancelled) {
      return createCancelledResult(input);
    }
    if (supportTurn && supportTurn.text) {
      const thinkingBlock = toThinkingBlock(supportTurn.reasoning);
      return complete(input, [
        ...(thinkingBlock ? [thinkingBlock] : []),
        {
          kind: 'text',
          text: supportTurn.text,
        },
      ]);
    }
    return handleCapture(input);
  };

  const handleWeeklyReflection = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const dayStartHour = input.snapshot.settings?.schedule?.dayStartHour ?? 0;
    const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(input.activeDate)
      ? input.activeDate
      : (formatLocalDateFromIso(getNowIso(input), dayStartHour) || formatLogicalDate(undefined, dayStartHour));
    const window = resolveReflectionWindow(anchorDate);
    // 评测 F13 数据侧排除：用户请求排除某领域时，对应维度不再进提示词
    const excludedDomains = detectReflectionExcludedDomains(input.text);
    const pack = buildReflectionPack(input.snapshot, {
      weekStart: window.weekStart,
      weekEnd: window.weekEnd,
      ...(input.reflectionOptions?.includeJournalExcerpts ? { includeJournalExcerpts: true } : {}),
      ...(excludedDomains.length > 0 ? { excludedDomains } : {}),
    });
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
    const result = await runReflection({
      providerPreset: input.provider.providerPreset,
      baseUrl: input.provider.baseUrl,
      model: input.provider.model ?? input.runtimeSettings.model,
      enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
      reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
      currentDate: anchorDate,
      timezone,
      weekPack: pack,
      ...(input.text.trim() ? { userRequest: input.text.trim() } : {}),
    }, createStructuredStreamOptions(input));

    if (isTurnCancelled(input) || (!result.ok && result.error.code === 'cancelled')) {
      return createCancelledResult(input);
    }

    if (!result.ok) {
      // 失败也保留思考（2026-11-15）：反思信结构化失败时展示模型思考过程。
      const failureThinkingBlock = toThinkingBlock(result.reasoning);
      return complete(input, [
        ...(failureThinkingBlock ? [failureThinkingBlock] : []),
        {
          kind: 'text',
          text: result.message?.trim() || '这次复盘没有生成成功，稍后可以再试一次。',
        },
      ]);
    }

    const letterId = createId();
    const digest = buildAIOperationDigest(input.snapshot, {
      weekStart: pack.weekStart,
      weekEnd: pack.weekEnd,
      dayStartHour: input.snapshot.settings?.schedule?.dayStartHour ?? 0,
    });
    const reflectionLetter: SaveReflectionLetterInput = {
      id: letterId,
      weekStart: pack.weekStart,
      weekEnd: pack.weekEnd,
      generatedAt: result.generatedAt,
      providerModel: result.normalizedModel,
      observations: result.letter.observations,
      suggestedAction: result.letter.suggestedAction,
      ...(pack.lastWeek
        ? {
          lastWeekReview: {
            lastLetterId: pack.lastWeek.letterId,
            actionTitle: pack.lastWeek.actionTitle,
            taskStatus: pack.lastWeek.taskStatus,
            comment: result.letter.lastWeekReviewComment,
          },
        }
        : {}),
      encouragement: result.letter.encouragement,
      derivedFrom: digest.items.length > 0
        ? [...pack.derivedFrom, 'aiActionExecutions']
        : pack.derivedFrom,
      aiOperationDigest: digest,
    };

    // 复盘信的动作走统一动作总线：先构造提案并过本地风险裁决，blocked 时不出卡。
    const pendingLetter = {
      id: letterId,
      weekStart: pack.weekStart,
      weekEnd: pack.weekEnd,
      suggestedAction: {
        ...result.letter.suggestedAction,
        status: 'suggested',
      },
    } as Parameters<typeof buildReflectionLetterProposal>[0];
    const proposal = buildReflectionLetterProposal(pendingLetter, result.letter.suggestedAction.title, {
      sessionId: input.sessionId,
      messageId: 'assistant-message-pending',
      nowIso: getNowIso(input),
    });
    const reflectionThinkingBlock = toThinkingBlock(result.reasoning);
    const decision = decideAIActionExecutionMode(proposal, {
      // M7：真实撤销信号（执行器全部非 blocked 工具均携带 undoPayload）。
      undoAvailable: isAIActionToolUndoable(proposal.toolName),
    });
    if (decision.executionMode === 'blocked') {
      return complete(input, [
        ...(reflectionThinkingBlock ? [reflectionThinkingBlock] : []),
        {
          kind: 'text',
          text: `复盘已经完成，但行动建议没有通过本地安全校验（${decision.reason}），本次不提供写入卡片。`,
        },
        { kind: 'reflection-letter', letterId },
      ], {
        reflectionLetter,
      });
    }

    return complete(input, [
      ...(reflectionThinkingBlock ? [reflectionThinkingBlock] : []),
      {
        kind: 'text',
        text: `这是基于你 ${pack.weekStart} 至 ${pack.weekEnd} 这 7 天记录的本周复盘，行动建议在下方卡片，确认后才会写入任务。`,
      },
      { kind: 'reflection-letter', letterId },
      {
        kind: 'action-proposal',
        proposalIds: [proposal.id],
      },
    ], {
      proposals: [proposal],
      reflectionLetter,
    });
  };

  /**
   * 写作请求链路（请假条/邮件/文案等）：自由对话面生成文本，附「只给文本、
   * 不产候选」约束；失败时如实降级文案，不产任务候选。
   */
  const handleWritingRequest = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const writingTurn = await runFreeformChatTurn(input, {
      contextSummarySuffix:
        '用户请求的是写作类文本（请假/检讨/求职信/心得/朋友圈文案/周记开头/开场白等体裁，'
        + '或润色/改写/扩写/翻译类改写请求），请直接给出成稿文本；'
        + '改写/翻译类请求只处理要改写的目标文本（冒号/引号后的例句或上一轮成稿），'
        + '例句里的日期、任务、饮食等内容是素材不是真实计划，不要产任何待确认候选；'
        + '也不要拆解任务。',
    });

    if (isTurnCancelled(input) || writingTurn?.cancelled) {
      return createCancelledResult(input);
    }

    if (writingTurn && writingTurn.text) {
      const thinkingBlock = toThinkingBlock(writingTurn.reasoning);
      return complete(input, [
        ...(thinkingBlock ? [thinkingBlock] : []),
        {
          kind: 'text',
          text: writingTurn.text,
        },
      ]);
    }

    // 写作失败也带思考（2026-11-15）：失败结果保留 reasoning 时如实展示。
    const writingFailureThinkingBlock = toThinkingBlock(writingTurn?.reasoning);
    return complete(input, [
      ...(writingFailureThinkingBlock ? [writingFailureThinkingBlock] : []),
      {
        kind: 'text',
        text: '这段写作内容暂时没有生成成功，可以换个说法或稍后再试。',
      },
    ]);
  };

  const runAIChatTurn = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    if (isTurnCancelled(input)) {
      return createCancelledResult(input);
    }

    // 流式开启时先发一条过程状态（真实正文/思考增量随 provider 回调到达）。
    if (input.runId && input.onDelta) {
      input.onDelta({
        runId: input.runId,
        kind: 'status',
        payload: '正在整理你的请求…',
        at: getNowIso(input),
      });
    }

    try {
      // 笔记证据每回合取一次（2026-11-17 F4）：调用方直传优先，缺省经 notesAPI
      // 收集（接口缺失/读失败降级为空数组，不拖垮回合）。
      const notesEvidence = input.notesEvidence ?? await collectNotesEvidence();
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      if (isWeeklyReflectionRequest(input.text)) {
        const reflectionResult = await handleWeeklyReflection(input);
        return reflectionResult.cancelled
          ? reflectionResult
          : withRoute('weekly-reflection', reflectionResult);
      }

      // 强外搜词在场时直通外搜（本地探测被跳过——「搜索最新喝水指南」不能被
      // 本地饮水分支截走）；泛词（查一下/查找）改到本地查询探测之后再判（M3）。
      const strongExternalResult = await handleExternalSearch(input, 'strong');
      if (strongExternalResult) {
        return strongExternalResult.cancelled
          ? strongExternalResult
          : withRoute('external-search-strong', strongExternalResult);
      }

      const actionResult = await handleActionProposals(input);
      if (actionResult) {
        return actionResult.cancelled
          ? actionResult
          : withRoute('action-proposals', actionResult);
      }

      // 写作分支（C16）：在动作意图之后、本地查询之前判定，取消/删除类动作仍优先；
      // 只给文本、不产候选，不再落入 capture 拆任务。
      if (isWritingRequest(input.text)) {
        const writingResult = await handleWritingRequest(input);
        return writingResult.cancelled
          ? writingResult
          : withRoute('writing', writingResult);
      }

      const queryResult = resolveQuery({
        text: input.text,
        snapshot: input.snapshot,
        activeDate: input.activeDate,
      });
      if (queryResult) {
        return withRoute('local-query', complete(input, [
          {
            kind: 'text',
            text: queryResult.answer,
          },
        ]));
      }

      // 泛外搜词（查一下/查找）在本地查询探测落空后再判（M3）：「查一下明天天气」
      // 类外搜意图照旧走外搜，「查一下明天有什么课」已被上面的本地查询直答。
      const weakExternalResult = await handleExternalSearch(input, 'weak');
      if (weakExternalResult) {
        return weakExternalResult.cancelled
          ? weakExternalResult
          : withRoute('external-search-weak', weakExternalResult);
      }

      // 情绪倾诉（C19）：在建议/回忆/录入之前承接纯倾诉请求。
      // 大段混杂（2026-11-18）：长混杂段并行 capture 附加候选卡，共情回复保留。
      if (isEmotionalSupportRequest(input.text)) {
        const supportResult = await attachMixedBlockCapture(
          input,
          await handleEmotionalSupport(input),
        );
        return supportResult.cancelled
          ? supportResult
          : withRoute('emotional-support', supportResult);
      }

      if (isAdviceQuestion(input.text)) {
        const adviceResult = await attachMixedBlockCapture(
          input,
          await handleAdvice(input, notesEvidence),
        );
        return adviceResult.cancelled
          ? adviceResult
          : withRoute('advice', adviceResult);
      }

      if (isRecallQuestion(input.text)) {
        const recallResult = await handleRecall(input, notesEvidence);
        return recallResult.cancelled
          ? recallResult
          : withRoute('recall', recallResult);
      }

      // 短追问继承（2.1.41 B）：null 时落 capture 原流程；结果自带路由标注
      // （直答/诚实回答→followup-inherit，重写交回区间召回→recall）。
      const followupResult = await handleFollowupInherit(input, notesEvidence);
      if (followupResult) {
        return followupResult;
      }

      // 保守多轮意图续接（第 4 批 M5）：仅在全部显式路由与短追问继承未命中时生效，
      // 且遇显式记录/任务/饮食/睡眠/习惯/饮水/反思/动作词一律退回 capture。
      const continuedRoute = shouldContinuePreviousIntent(input.text, input.turnContext);
      if (continuedRoute === 'advice') {
        const adviceResult = await attachMixedBlockCapture(
          input,
          await handleAdvice(input, notesEvidence),
        );
        return adviceResult.cancelled
          ? adviceResult
          : withRoute('advice', adviceResult);
      }
      if (continuedRoute === 'writing') {
        const writingResult = await handleWritingRequest(input);
        return writingResult.cancelled
          ? writingResult
          : withRoute('writing', writingResult);
      }
      if (continuedRoute === 'emotional-support') {
        const supportResult = await attachMixedBlockCapture(
          input,
          await handleEmotionalSupport(input),
        );
        return supportResult.cancelled
          ? supportResult
          : withRoute('emotional-support', supportResult);
      }

      const captureResult = await handleCapture(input);
      return captureResult.cancelled
        ? captureResult
        : withRoute('capture', captureResult);
    } catch (error) {
      if (isTurnCancelled(input)) {
        return createCancelledResult(input);
      }
      return createFailureResult(input, createId, error);
    }
  };

  return {
    runAIChatTurn,
  };
};

/**
 * 侧边栏#3：联网搜索通道返回的 citations 一律是网页来源。历史载荷（主进程
 * webSearch / 各路注入实现）把 sourceType 固化为 'systemSummary'，编排层在
 * citations 块构建前统一归一为 'web'，右栏依据页签按「网页来源」标注。
 */
const normalizeWebSearchCitations = (
  citations: AIAssistantCitation[],
): AIAssistantCitation[] =>
  citations.map((citation) => (
    citation.sourceType === 'web'
      ? citation
      : { ...citation, sourceType: 'web' as const }
  ));

/** 默认联网搜索实现：走 aiClientService.webSearch / preload aiWebSearch 通道，并透传 runId。 */
const defaultRunAIWebSearch: NonNullable<AIChatOrchestratorDeps['runAIWebSearch']> = async ({
  query,
  runId,
}: {
  query: string;
  sendLocalContext: boolean;
  runId?: string;
}) => {
  try {
    let result;
    if (typeof aiClientService?.webSearch === 'function') {
      result = await aiClientService.webSearch({ query }, runId);
    } else {
      const electronAPI = getElectronAPIWithAIStream();
      if (!electronAPI?.aiWebSearch) {
        return { answer: '', citations: [], status: 'unavailable' as const };
      }
      result = await electronAPI.aiWebSearch(
        runId ? { query, runId } : { query },
        runId,
      );
    }

    if (result.status === 'cancelled') {
      return { answer: '', citations: [], status: 'cancelled' as const };
    }
    if (!result.ok || result.status !== 'searched') {
      return {
        answer: '',
        citations: [],
        status: result.status === 'disabled' ? ('disabled' as const) : ('unavailable' as const),
      };
    }

    return {
      answer: result.answer,
      citations: result.citations,
      status: 'searched' as const,
    };
  } catch {
    return { answer: '', citations: [], status: 'unavailable' as const };
  }
};

const defaultAIChatOrchestrator = createAIChatOrchestrator({
  runAIWebSearch: defaultRunAIWebSearch,
});

export const runAIChatTurn = defaultAIChatOrchestrator.runAIChatTurn;
