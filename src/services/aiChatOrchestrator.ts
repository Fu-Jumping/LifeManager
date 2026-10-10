import { aiClientService } from './aiClient';
import {
  buildAIAssistantContextPack,
  searchAIAssistantContextPack,
} from './aiAssistantContextPack';
import { buildAIActionProposalsFromUserText } from './aiActionProposalBuilder';
import { executeAIActionProposal as defaultExecuteAIActionProposal } from './aiActionExecutor';
import { resolveAIAssistantQuery as defaultResolveAIAssistantQuery } from './aiAssistantQuery';
import { buildAIClarificationStates } from './aiClarificationFlow';
import { createEmptyAIAssistantParsePayload } from '../shared/ai/schemas';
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
  nowIso?: string;
}

export interface RunAIChatTurnResult {
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  clarifications: AIClarificationState[];
}

export interface AIWebSearchResult {
  answer: string;
  citations: AIAssistantCitation[];
}

export interface AIChatOrchestratorDeps {
  parseInput?: (input: AIAssistantParseInput) => Promise<AIAssistantParseResult>;
  coach?: typeof aiClientService.runCoach;
  buildContextPack?: typeof buildAIAssistantContextPack;
  searchContextPack?: typeof searchAIAssistantContextPack;
  buildActionProposals?: typeof buildAIActionProposalsFromUserText;
  executeAIActionProposal?: typeof defaultExecuteAIActionProposal;
  resolveQuery?: typeof defaultResolveAIAssistantQuery;
  buildClarificationStates?: typeof buildAIClarificationStates;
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

const isRecallQuestion = (text: string): boolean =>
  /[?？]/u.test(text)
  || /之前|上周|以前|哪些|什么记录|记得/u.test(text);

const isAdviceQuestion = (text: string): boolean =>
  /建议|怎么办|怎么做|规划|怎么样|如何/u.test(text);

const needsExternalSearch = (text: string): boolean =>
  /最新|联网|搜索|查一下|查找|资料/u.test(text);

const mentionsLocalRecords = (text: string): boolean =>
  /我的|我最近|记录|任务|日记|睡眠|饮食/u.test(text);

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
  const buildContextPack = deps.buildContextPack ?? buildAIAssistantContextPack;
  const searchContextPack = deps.searchContextPack ?? searchAIAssistantContextPack;
  const buildActionProposals =
    deps.buildActionProposals ?? buildAIActionProposalsFromUserText;
  const executeAIActionProposal =
    deps.executeAIActionProposal ?? defaultExecuteAIActionProposal;
  const resolveQuery = deps.resolveQuery ?? defaultResolveAIAssistantQuery;
  const buildClarifications =
    deps.buildClarificationStates ?? buildAIClarificationStates;
  const createId = deps.createId ?? createDefaultId;

  const complete = (
    input: RunAIChatTurnInput,
    blocks: AIChatBlock[],
    extras: {
      proposals?: AIActionProposal[];
      executions?: AIActionExecution[];
      clarifications?: AIClarificationState[];
    } = {},
  ): RunAIChatTurnResult => ({
    userMessage: createUserMessage(input, createId),
    assistantMessage: createAssistantMessage(input, createId, blocks),
    proposals: extras.proposals ?? [],
    executions: extras.executions ?? [],
    clarifications: extras.clarifications ?? [],
  });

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

    const result = await deps.runAIWebSearch?.({
      query: input.text,
      sendLocalContext: false,
    });

    return complete(input, [
      {
        kind: 'text',
        text: result?.answer ?? '已完成联网搜索。',
      },
      {
        kind: 'citations',
        citations: result?.citations ?? [],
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

    const executions: AIActionExecution[] = [];
    for (const proposal of proposals) {
      if (proposal.executionMode === 'auto') {
        const result = await executeAIActionProposal({
          proposal,
          activeDate: input.activeDate,
          weekRange: input.weekRange,
          executor: 'auto',
          nowIso: getNowIso(input),
        });
        executions.push(result.execution);
      }
    }

    const blocks: AIChatBlock[] = [
      {
        kind: 'text',
        text: executions.length > 0
          ? '我已准备好这次修改，并完成了低风险可撤销动作。'
          : '我已整理出需要你确认的操作。',
      },
      {
        kind: 'action-proposal',
        proposalIds: proposals.map((proposal) => proposal.id),
      },
    ];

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

    const blocks: AIChatBlock[] = [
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
    const recallResult = searchContextPack(contextPack, input.text);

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

  const handleCapture = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    const result = await parseInput(createParseInput(input));

    return complete(input, [
      {
        kind: 'text',
        text: result.ok
          ? '我已把这段内容整理成候选项，你可以继续确认或编辑。'
          : result.message,
      },
      {
        kind: 'candidate-set',
        payload: result.parsed,
      },
    ]);
  };

  const runAIChatTurn = async (
    input: RunAIChatTurnInput,
  ): Promise<RunAIChatTurnResult> => {
    try {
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
