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
import { resolveRecallDateRange } from '../shared/ai/recallDateRange';
import { buildRecentWellnessDigest } from './wellnessTrends';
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
import type { AIChatPendingCandidateRef } from '../types/ai';
import { applyPendingCandidateFieldCarryOver } from './aiChat/pendingCandidateCarryOver';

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
  /** 周复盘分支专用：外发确认弹层的用户选择（日记摘要是否随发）。 */
  reflectionOptions?: {
    includeJournalExcerpts: boolean;
  };
  /** 流式轮次关联 id：存在时 provider 增量经 aiClient 订阅转发给 onDelta。 */
  runId?: string;
  /** 流式事件出口（正文/思考增量与过程状态）。缺省走整段语义。 */
  onDelta?: (event: AIChatStreamEvent) => void;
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
}

export interface AIWebSearchResult {
  answer: string;
  citations: AIAssistantCitation[];
  /**
   * 搜索执行状态（对齐 aiWebSearch 服务的 RunAIWebSearchResult.status）。
   * 缺省视为已搜索（向后兼容旧调用方）；非 'searched' 一律按服务不可用如实提示。
   */
  status?: 'disabled' | 'requires-consent' | 'unavailable' | 'searched';
}

export interface AIChatOrchestratorDeps {
  parseInput?: (input: AIAssistantParseInput) => Promise<AIAssistantParseResult>;
  coach?: typeof aiClientService.runCoach;
  freeformChat?: typeof aiClientService.runFreeformChat;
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
  id: createId(),
  sessionId: input.sessionId,
  role: 'assistant',
  createdAt: getNowIso(input),
  text: blocks.find((block) => block.kind === 'text')?.text,
  blocks,
  status,
  ...(errorMessage ? { errorMessage } : {}),
});

// 回忆链路只承接明确的回顾型问句：裸问号不触发（「怎么调整？」一类问题
// 应走建议/对话链路），“之前/上周/记得”等词必须带追问边界，避免把
// 「25号之前交房租」「明早记得去银行」这类录入句劫持成本地查询。
const isRecallQuestion = (text: string): boolean =>
  /哪些|哪门|哪门课|哪几|哪天|哪一天|什么记录|还记得|记得吗|记不记得/u.test(text)
  || /上[上周]{1,2}[^？?；。，,]{0,8}(干|做|吃|睡|花|学|玩|过|多少|怎么样|哪些|什么)/u.test(text)
  || /(之前|上次|以前)[^？?；。，,]{0,6}(的记录|发生|说过|做过|干过|吃过|记过|记了|提到|多少|怎么样)/u.test(text);

const isAdviceQuestion = (text: string): boolean =>
  /建议|怎么办|怎么做|规划|怎么样|如何|调整|改善|优先级|分析|够不够|值不值|划算|合适/u.test(text);

// 外搜意图两段式（M3，2026-10-28 高危速修）：强外搜词（联网/搜索/最新/查资料）
// 直通外搜分支，排在本地查询之前——「搜索最新喝水指南」不会被本地饮水分支反向截走；
// 泛词（查一下/查找/搜一下）不再提前截胡——「帮我查一下明天有什么课」问的是本地数据，
// 先过本地查询探测直答，探测落空（如「查一下明天天气」）再落外搜。裸「资料」收窄为
// 「查资料」（「整理学习资料」不是外搜意图）。
const STRONG_EXTERNAL_SEARCH_PATTERN = /最新|联网|搜索|查资料/u;
const WEAK_EXTERNAL_SEARCH_PATTERN = /查一下|查找|搜一下/u;

const mentionsLocalRecords = (text: string): boolean =>
  /我的|我最近|记录|任务|日记|睡眠|饮食/u.test(text);

/** 周复盘专用指令的确定性匹配：快捷指令/周历入口发送规范文本，自由输入命中同族文案兜底。 */
export { WEEKLY_REFLECTION_COMMAND_TEXT };

// “复盘/反思信”是本产品里周复盘的强信号（含「复盘一下我这周」「只复盘学习」
// 这类口语变体）；「骂醒」是「写封信骂醒我」类的严厉复盘请求，同走周复盘链路
// （信件语气分寸由反思信提示词的严格请求条目约束）。周复盘链路只基于周数据写信。
// 「重写一封/再写一封/再来一封」是多轮追问形态（MT04）：语气调整类重写要回到
// 反思信引擎，不得落入自由对话兜底；但句中带写作体裁名词时（「重写一封请假条」）
// 是写作请求的追问，不进周复盘。
const EXPLICIT_REFLECTION_NOUN_PATTERN = /反思信|骂醒/u;
const BARE_REFLECTION_PATTERN = /复盘/u;
const REFLECTION_REWRITE_PATTERN = /(?:再写|重写|再来)一封|写封信/u;
const WRITING_GENRE_NOUN_PATTERN = /请假|消息|邮件|短信|文案|申请|通知|说明|回复/u;
// H3（2026-10-28 高危速修）：裸「复盘」的宾语域守卫——「复盘一道数学题」「复盘一下
// 这局棋」是对具体对象的复盘请求，不是对一周数据的周复盘，误进周复盘链路会落一封
// 无关反思信；用户纠正语往往还含「复盘」二字，路由每轮只看当前一句，每纠正一次
// 多落一封。宾语命中非周复盘对象时放行到 capture（按普通记录处理）。
// 「反思信/骂醒」语义自身足够强，不受守卫影响。
const NON_REFLECTION_OBJECT_PATTERN =
  /复盘[^，。；？?！!]{0,10}(?:数学题|这道题|那道题|错题|题目|棋局|这局|那局|这盘|那盘|比赛|对局|代码|bug|漏洞|实验报告|论文|作业|卷子)/u;

const isWeeklyReflectionRequest = (text: string): boolean => {
  // 「反思信/骂醒」是明确的周复盘请求，直通；裸「复盘」须过宾语域守卫。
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

// 写作请求（C16）：宾语必须为文本体裁（请假/消息/邮件…），不得用裸「写」匹配，
// 且排除任务名词——「写一条明天背单词的任务」仍走 capture 产任务候选。
// 第二形态（C22）：体裁名词与写动词之间允许少量修饰（「写一段社团纳新自我介绍」），
// 仅限「(自我)介绍」体裁，任务名词守卫照常生效。
// 体裁扩展（MT15）：「周记开头」「开场白」是明确的写作产物（区别于「写日记」的
// 记录意图——日记/日报由 RECORD_INTENT 与 capture 日记草稿承接，不进本词表）。
const WRITING_REQUEST_PATTERN =
  /(?:帮我)?写(?:一)?(?:条|封|个|份|段)?(?:请假|消息|邮件|短信|文案|信|申请|通知|说明|回复)|(?:帮我)?写(?:一)?(?:条|封|个|份|段)?[^，。；？?！!]{0,12}(?:(?:自我)?介绍|周记开头|开场白)/u;
const WRITING_TASK_NOUN_PATTERN = /任务|待办|提醒|计划/u;

const isWritingRequest = (text: string): boolean =>
  WRITING_REQUEST_PATTERN.test(text) && !WRITING_TASK_NOUN_PATTERN.test(text);

// 纯情绪倾诉/求陪伴（C19/C08 同族）：明确的倾诉信号词直走对话共情，不进
// capture 拆解。记录动词在场（「记一下，今天考砸了很难受」）仍是录入意图，
// 守卫放行 capture。
const EMOTIONAL_SUPPORT_PATTERN =
  /跟我说说话|陪我(聊|说说)|安慰我|倾诉|心里(很|特别)?(难受|堵|压抑)|心情(很|特别)?(不好|糟|差|低落)|难受(死了|极了)|想哭|压力(好大|太大|很大)|崩溃/u;
const RECORD_INTENT_PATTERN = /记(?:一下|一条|录)|写(?:日记|日报)|打卡|补(?:记|卡)/u;

const isEmotionalSupportRequest = (text: string): boolean =>
  EMOTIONAL_SUPPORT_PATTERN.test(text) && !RECORD_INTENT_PATTERN.test(text);

const createConsentClarification = (): AIClarificationState => ({
  id: 'clarification-web-search-consent',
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
    timezone: 'Asia/Shanghai',
    // 能力#6：对话路径 parse 上下文与每日总结页解析路径对齐
    // （周区间 / 饮水默认目标 / 近期健康摘要），提示词消费面 prompts.ts 同源。
    weekStartDate: input.weekRange.start,
    weekEndDate: input.weekRange.end,
    activeDate: input.activeDate,
    // settings.diet 为可选节（评测种子 settings:{} 即命中），diet 本身也须可选链，
    // 否则 capture 链路在解析上下文构建处即抛 TypeError。
    dailyWaterGoal: input.snapshot.settings?.diet?.dailyWaterGoal,
    currentPage: input.entry.currentPage,
    sourceLabel: input.entry.sourceLabel,
    sourceIntent: input.entry.initialIntent,
    contextSummary: input.entry.contextSummary,
    recentWellnessDigest: buildRecentWellnessDigest(
      input.snapshot,
      input.activeDate,
      getNowIso(input).slice(0, 10),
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
const THINKING_TRUNCATION_SUFFIX = '\n\n……（思考内容过长，已截断）';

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

/** 流式开启（runId + onDelta 齐备）时构造 aiClient 的订阅选项；缺省 undefined 走整段。 */
const resolveStreamOptions = (
  input: Pick<RunAIChatTurnInput, 'runId' | 'onDelta'>,
): { runId: string; onDelta: (event: AIChatStreamEvent) => void } | undefined =>
  input.runId && input.onDelta
    ? { runId: input.runId, onDelta: input.onDelta }
    : undefined;

/**
 * 结构化链路（coach/capture parse/reflection）的流式订阅包装（流式#3）：
 * 这些链路的原始响应是 JSON 协议载荷，text-delta 逐字上屏会在正文区生长原始 JSON。
 * 过滤后仅 reasoning/status 事件进流（思考渐进披露保持），整段结果完成后仍由
 * 现有格式化分支整体上屏；freeform 链路（正文即最终答复）保持不过滤。
 */
const createStructuredStreamOptions = (
  input: Pick<RunAIChatTurnInput, 'runId' | 'onDelta'>,
): { runId: string; onDelta: (event: AIChatStreamEvent) => void } | undefined => {
  if (!input.runId || !input.onDelta) {
    return undefined;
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

  /** 阶段 1：提案产生即经 turnSink 落库（best-effort，失败由 sink 记账；
   * 与执行同款防御性兜底——sink 实现异常不得掀翻回合语义）。 */
  const recordProposalsViaSink = async (proposals: AIActionProposal[]): Promise<void> => {
    for (const proposal of proposals) {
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
    const matched = cue === 'strong'
      ? STRONG_EXTERNAL_SEARCH_PATTERN.test(input.text)
      : WEAK_EXTERNAL_SEARCH_PATTERN.test(input.text);
    if (!matched) {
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

    if (input.toolState.localRecords && mentionsLocalRecords(input.text)) {
      const clarification = createConsentClarification();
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
      sendLocalContext: false,
    });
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
      await recordProposalsViaSink(proposals);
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
      await recordProposalsViaSink(proposals);
      return complete(input, [
        {
          kind: 'text',
          text: '我找到多个可能目标，需要你先确认。',
        },
        toClarificationBlock(clarifications),
      ], {
        proposals,
        clarifications,
      });
    }

    const { executions, failureWarnings, proposals: effectiveProposals } =
      await executeAutoProposals(input, proposals);
    await recordProposalsViaSink(effectiveProposals);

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
  ): Promise<RunAIChatTurnResult> => {
    const contextPack = buildContextPack(input.snapshot, {
      source: input.entry.source,
      activeDate: input.activeDate,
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
    const coachResult = await coach({
      providerPreset: input.provider.providerPreset,
      baseUrl: input.provider.baseUrl,
      model: input.provider.model ?? input.runtimeSettings.model,
      enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
      reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
      input: input.text,
      context: {
        currentDate: input.activeDate,
        timezone: 'Asia/Shanghai',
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

  const handleRecall = (
    input: RunAIChatTurnInput,
  ): RunAIChatTurnResult => {
    const contextPack = buildContextPack(input.snapshot, {
      source: input.entry.source,
      activeDate: input.activeDate,
    });
    // 「上上周/上周(周X)」等锚定词解析成精确自然周区间，交给检索层只引用
    // 区间内证据；无锚点词时保持既有全库检索。
    const dateRange = resolveRecallDateRange(input.text, input.activeDate);
    const recallResult = searchContextPack(
      contextPack,
      input.text,
      ...(dateRange ? [{ dateRange }] : []),
    );

    return complete(input, [
      {
        kind: 'text',
        text: recallResult.answer,
      },
      {
        kind: 'citations',
        citations: recallResult.citations,
      },
    ]);
  };

  const runFreeformChatTurn = async (
    input: RunAIChatTurnInput,
    options?: { contextSummarySuffix?: string },
  ): Promise<{ text: string; reasoning?: string } | null> => {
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
          timezone: 'Asia/Shanghai',
          currentPage: input.entry.currentPage,
          sourceLabel: input.entry.sourceLabel,
          contextSummary: options?.contextSummarySuffix
            ? [input.entry.contextSummary, options.contextSummarySuffix]
              .filter((part): part is string => Boolean(part?.trim()))
              .join('\n')
            : input.entry.contextSummary,
        },
      }, resolveStreamOptions(input));

      const replyText = result.ok ? result.replyText.trim() : '';
      if (!replyText) {
        return null;
      }

      return {
        text: replyText,
        ...(result.reasoning?.trim() ? { reasoning: result.reasoning.trim() } : {}),
      };
    } catch {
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

  const handleCapture = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const result = await parseInput(createParseInput(input), createStructuredStreamOptions(input));

    if (!result.ok) {
      return complete(input, [
        {
          kind: 'text',
          text: result.message,
        },
      ]);
    }

    // 澄清入口统一：capture 解析澄清与动作提案澄清共用 AIClarificationState
    // 模型，随 result.clarifications 返回（生命周期留存由会话层负责）。
    const parseClarificationStates = buildParseClarificationStates(
      result.parsed.clarificationQuestions,
    );

    // 星期矛盾澄清（R43）：「今天周X」与实际不符时必出澄清（拍板口径）；
    // parse 已自行就星期出澄清时去重，避免同题两问。
    const weekdayConflict = extractTodayWeekdayConflict(input.text, input.activeDate);
    const parseAlreadyClarifiesWeekday = /周|星期|礼拜/u.test(
      JSON.stringify(result.parsed.clarificationQuestions),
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
      if (freeformTurn) {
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
      return complete(input, [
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
    result.parsed = applyPendingCandidateFieldCarryOver(
      result.parsed,
      input.recentCandidates ?? [],
    );
    const updateProposals = result.parsed.taskUpdates
      .map((candidate) => buildTaskUpdateProposalFromCandidate({
        candidate,
        tasks: input.snapshot.tasks,
        sessionId: input.sessionId,
        messageId: 'assistant-message-pending',
        nowIso: getNowIso(input),
        createId,
      }))
      .filter((proposal): proposal is AIActionProposal => proposal !== null);

    const {
      executions: updateExecutions,
      failureWarnings: updateFailureWarnings,
      proposals: effectiveUpdateProposals,
    } = await executeAutoProposals(input, updateProposals);
    await recordProposalsViaSink(effectiveUpdateProposals);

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

  // 纯情绪倾诉（C19）：直走 freeform 共情对话；freeform 不可用时不伪装共情，
  // 回落 capture 的诚实链路（如实提示/澄清），不产任何写库候选。
  const handleEmotionalSupport = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const supportTurn = await runFreeformChatTurn(input);
    if (supportTurn) {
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
    const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(input.activeDate)
      ? input.activeDate
      : getNowIso(input).slice(0, 10);
    const window = resolveReflectionWindow(anchorDate);
    // 评测 F13 数据侧排除：用户请求排除某领域时，对应维度不再进提示词
    const excludedDomains = detectReflectionExcludedDomains(input.text);
    const pack = buildReflectionPack(input.snapshot, {
      weekStart: window.weekStart,
      weekEnd: window.weekEnd,
      ...(input.reflectionOptions?.includeJournalExcerpts ? { includeJournalExcerpts: true } : {}),
      ...(excludedDomains.length > 0 ? { excludedDomains } : {}),
    });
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

    if (!result.ok) {
      return complete(input, [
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
        '用户请求的是写作类文本（请假/消息/邮件/周记开头/开场白等），请直接给出成稿文本；'
        + '不要拆解任务、不要提出任何待确认候选。',
    });

    if (writingTurn) {
      const thinkingBlock = toThinkingBlock(writingTurn.reasoning);
      return complete(input, [
        ...(thinkingBlock ? [thinkingBlock] : []),
        {
          kind: 'text',
          text: writingTurn.text,
        },
      ]);
    }

    return complete(input, [
      {
        kind: 'text',
        text: '这段写作内容暂时没有生成成功，可以换个说法或稍后再试。',
      },
    ]);
  };

  const runAIChatTurn = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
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
      if (isWeeklyReflectionRequest(input.text)) {
        return await handleWeeklyReflection(input);
      }

      // 强外搜词在场时直通外搜（本地探测被跳过——「搜索最新喝水指南」不能被
      // 本地饮水分支截走）；泛词（查一下/查找）改到本地查询探测之后再判（M3）。
      const strongExternalResult = await handleExternalSearch(input, 'strong');
      if (strongExternalResult) {
        return strongExternalResult;
      }

      const actionResult = await handleActionProposals(input);
      if (actionResult) {
        return actionResult;
      }

      // 写作分支（C16）：在动作意图之后、本地查询之前判定，取消/删除类动作仍优先；
      // 只给文本、不产候选，不再落入 capture 拆任务。
      if (isWritingRequest(input.text)) {
        return await handleWritingRequest(input);
      }

      const queryResult = resolveQuery({
        text: input.text,
        snapshot: input.snapshot,
        activeDate: input.activeDate,
      });
      if (queryResult) {
        return complete(input, [
          {
            kind: 'text',
            text: queryResult.answer,
          },
        ]);
      }

      // 泛外搜词（查一下/查找）在本地查询探测落空后再判（M3）：「查一下明天天气」
      // 类外搜意图照旧走外搜，「查一下明天有什么课」已被上面的本地查询直答。
      const weakExternalResult = await handleExternalSearch(input, 'weak');
      if (weakExternalResult) {
        return weakExternalResult;
      }

      // 情绪倾诉（C19）：在建议/回忆/录入之前承接纯倾诉请求。
      if (isEmotionalSupportRequest(input.text)) {
        return await handleEmotionalSupport(input);
      }

      if (isAdviceQuestion(input.text)) {
        return await handleAdvice(input);
      }

      if (isRecallQuestion(input.text)) {
        return handleRecall(input);
      }

      return await handleCapture(input);
    } catch (error) {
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

/** 默认联网搜索实现：走 preload aiWebSearch 通道（主进程 Tavily HTTP / 原生路径）。 */
const defaultRunAIWebSearch: NonNullable<AIChatOrchestratorDeps['runAIWebSearch']> = async ({
  query,
}: {
  query: string;
  sendLocalContext: boolean;
}) => {
  const electronAPI = getElectronAPIWithAIStream();
  if (!electronAPI?.aiWebSearch) {
    return { answer: '', citations: [], status: 'unavailable' as const };
  }

  try {
    const result = await electronAPI.aiWebSearch({ query });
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
