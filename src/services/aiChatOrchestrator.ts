import { aiClientService } from './aiClient';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from './aiAssistantContextPack';
import { buildAIActionProposalsFromUserText, buildTaskUpdateProposalFromCandidate } from './aiActionProposalBuilder';
import { executeAIActionProposal as defaultExecuteAIActionProposal } from './aiActionExecutor';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { buildReflectionLetterProposal } from './reflectionActionBridge';
import {
  resolveReflectionWindow,
  WEEKLY_REFLECTION_COMMAND_TEXT,
} from './reflectionWindow';
import { buildWeeklyReflectionPack } from './weeklyReflectionPack';
import { buildAIOperationDigest } from './aiOperationDigest';
import { resolveAIAssistantQuery as defaultResolveAIAssistantQuery } from './aiAssistantQuery';
import { buildAIClarificationStates, buildParseClarificationStates } from './aiClarificationFlow';
import { createEmptyAIAssistantParsePayload } from '../shared/ai/schemas';
import { resolveRecallDateRange } from '../shared/ai/recallDateRange';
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
import type { AIProviderPreset } from '../shared/ai/providerTypes';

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
  /** 周复盘分支专用：外发确认弹层的用户选择（日记摘要是否随发）。 */
  reflectionOptions?: {
    includeJournalExcerpts: boolean;
  };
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
  /建议|怎么办|怎么做|规划|怎么样|如何|调整|改善|优先级/u.test(text);

const needsExternalSearch = (text: string): boolean =>
  /最新|联网|搜索|查一下|查找|资料/u.test(text);

const mentionsLocalRecords = (text: string): boolean =>
  /我的|我最近|记录|任务|日记|睡眠|饮食/u.test(text);

/** 周复盘专用指令的确定性匹配：快捷指令/周历入口发送规范文本，自由输入命中同族文案兜底。 */
export { WEEKLY_REFLECTION_COMMAND_TEXT };

// “复盘/反思信”是本产品里周复盘的强信号（含「复盘一下我这周」「只复盘学习」
// 这类口语变体）；「骂醒」是「写封信骂醒我」类的严厉复盘请求，同走周复盘链路
// （信件语气分寸由反思信提示词的严格请求条目约束）。周复盘链路只基于周数据写信。
const isWeeklyReflectionRequest = (text: string): boolean =>
  /反思信|复盘|骂醒/u.test(text);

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

const createParseInput = (
  input: RunAIChatTurnInput,
): AIAssistantParseInput => ({
  providerPreset: input.provider.providerPreset,
  baseUrl: input.provider.baseUrl,
  model: input.provider.model ?? input.runtimeSettings.model,
  enableStreaming: input.provider.enableStreaming ?? input.runtimeSettings.streaming,
  reasoningEffort: input.runtimeSettings.reasoningEffort ?? 'default',
  input: input.text,
  context: {
    currentDate: input.activeDate,
    timezone: 'Asia/Shanghai',
    activeDate: input.activeDate,
    currentPage: input.entry.currentPage,
    sourceLabel: input.entry.sourceLabel,
    sourceIntent: input.entry.initialIntent,
    contextSummary: input.entry.contextSummary,
  },
});

const createCandidatePayloadFromCoach = (
  coachResult: AIAssistantCoachResponse,
): AIAssistantParsePayload | null => {
  if (!coachResult.ok) {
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

  /**
   * 自动执行低风险提案。写入失败不掀翻整轮：失败原因以警告呈现，提案保留
   * 供手动确认（评测种子与真实库 id 不一致等环境差异也会走到这里，行为与
   * 真实用户「目标已被删除」一致）。
   */
  const executeAutoProposals = async (
    input: RunAIChatTurnInput,
    proposals: AIActionProposal[],
  ): Promise<{ executions: AIActionExecution[]; failureWarnings: string[] }> => {
    const executions: AIActionExecution[] = [];
    const failureWarnings: string[] = [];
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
      } catch (error) {
        failureWarnings.push(
          `「${proposal.title}」自动执行失败：${error instanceof Error ? error.message : '未知原因'}，已保留提案供你手动确认。`,
        );
      }
    }

    return { executions, failureWarnings };
  };

  const handleExternalSearch = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult | null> => {
    if (!needsExternalSearch(input.text)) {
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
          text: '联网搜索还没有配置，我暂时查不了外部信息。你可以在设置里配置搜索服务后再试，或者直接问我不需要联网的问题。',
        },
      ]);
    }

    const citations = result.citations ?? [];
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

    const { executions, failureWarnings } = await executeAutoProposals(input, proposals);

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
      proposalIds: proposals.map((proposal) => proposal.id),
    });

    if (executions.length > 0) {
      blocks.push({
        kind: 'execution-status',
        executionIds: executions.map((execution) => execution.id),
      });
    }

    return complete(input, blocks, {
      proposals,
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
      },
      contextPack,
    });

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

    const candidatePayload = createCandidatePayloadFromCoach(coachResult);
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
          contextSummary: input.entry.contextSummary,
        },
      });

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
    const result = await parseInput(createParseInput(input));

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

    if (!hasMeaningfulCandidates(result.parsed)) {
      if (result.parsed.clarificationQuestions.length > 0) {
        return complete(input, [
          {
            kind: 'text',
            text: '我需要先确认几个问题，才能整理出可靠的内容。',
          },
          {
            kind: 'clarification',
            questions: result.parsed.clarificationQuestions,
          },
        ], {
          clarifications: parseClarificationStates,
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

    // 修改-新建分层（意图分层）：capture 产出的 taskUpdates 候选在本地目标
    // 唯一命中时升级为动作提案（与动作链路同款低风险自动执行 + 撤销语义）；
    // 候选本身保留在载荷里，用户仍可在候选卡编辑或改指认目标。多目标或低于
    // 相关性下限的更新不升级，只保留候选。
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

    const { executions: updateExecutions, failureWarnings: updateFailureWarnings } =
      await executeAutoProposals(input, updateProposals);

    if (updateProposals.length > 0) {
      blocks.push({
        kind: 'action-proposal',
        proposalIds: updateProposals.map((proposal) => proposal.id),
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
      proposals: updateProposals,
      executions: updateExecutions,
      clarifications: parseClarificationStates,
    });
  };

  const handleWeeklyReflection = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(input.activeDate)
      ? input.activeDate
      : getNowIso(input).slice(0, 10);
    const window = resolveReflectionWindow(anchorDate);
    const pack = buildReflectionPack(input.snapshot, {
      weekStart: window.weekStart,
      weekEnd: window.weekEnd,
      ...(input.reflectionOptions?.includeJournalExcerpts ? { includeJournalExcerpts: true } : {}),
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
    });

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
    const decision = decideAIActionExecutionMode(proposal, { undoAvailable: true });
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

  const runAIChatTurn = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    try {
      if (isWeeklyReflectionRequest(input.text)) {
        return await handleWeeklyReflection(input);
      }

      const externalResult = await handleExternalSearch(input);
      if (externalResult) {
        return externalResult;
      }

      const actionResult = await handleActionProposals(input);
      if (actionResult) {
        return actionResult;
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

const defaultAIChatOrchestrator = createAIChatOrchestrator();

export const runAIChatTurn = defaultAIChatOrchestrator.runAIChatTurn;
