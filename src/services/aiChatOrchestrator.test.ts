// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createEmptyAIAssistantParsePayload } from '../shared/ai/schemas';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  AI_CHAT_SCENARIO_MATRIX,
  createAIChatScenarioSnapshot,
} from '../shared/ai/chatScenarioFixtures';
import { createAIChatOrchestrator, WEB_SEARCH_CONSENT_CLARIFICATION_ID } from './aiChatOrchestrator';
import type {
  AIAssistantCoachResponse,
  AIAssistantEntryContext,
  AIAssistantParseResult,
  AIActionExecution,
  AIActionProposal,
  AIFreeformChatResponse,
  AIModelRuntimeSettings,
  AIReflectionLetterResponse,
  WeeklyReflectionPack,
} from '../types/ai';
import type { DBData } from '../types';

const WEEK_RANGE = {
  start: '2026-05-18',
  end: AI_CHAT_FIXTURE_ACTIVE_DATE,
};

const ENTRY: AIAssistantEntryContext = {
  requestId: 'entry-1',
  source: 'ai-assistant',
  currentPage: 'AI 助手',
  sourceLabel: 'AI 助手',
  description: '全局 AI 助手',
  activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
};

const RUNTIME_SETTINGS: AIModelRuntimeSettings = {
  mode: 'standard',
  model: 'gpt-test',
  maxTokens: 4096,
  contextWindow: 32000,
  streaming: false,
};

const createParseResult = (): AIAssistantParseResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-test',
  surface: 'responses',
  readiness: 'green',
  parsedAt: AI_CHAT_FIXTURE_NOW,
  latencyMs: 1,
  message: 'ok',
  warnings: [],
  parsed: {
    ...createEmptyAIAssistantParsePayload(),
    dietCandidates: [
      {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        mealType: 'lunch',
        name: '鸡胸肉沙拉',
      },
    ],
  },
  error: null,
});

const createEmptyParseResult = (): AIAssistantParseResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-test',
  surface: 'responses',
  readiness: 'green',
  parsedAt: AI_CHAT_FIXTURE_NOW,
  latencyMs: 1,
  message: 'ok',
  warnings: [],
  parsed: createEmptyAIAssistantParsePayload(),
  error: null,
});

const createFreeformChatResult = (): AIFreeformChatResponse => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-test',
  surface: 'responses',
  readiness: 'green',
  repliedAt: AI_CHAT_FIXTURE_NOW,
  latencyMs: 1,
  message: '对话完成',
  replyText: '你好呀，我在。今天想聊点什么，或者要记录点什么？',
  error: null,
});

const createCoachResult = (): AIAssistantCoachResponse => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-test',
  surface: 'responses',
  readiness: 'green',
  coachedAt: AI_CHAT_FIXTURE_NOW,
  latencyMs: 1,
  message: 'ok',
  warnings: [],
  coached: {
    summary: '最近睡眠偏晚，建议先固定起床时间。',
    suggestions: ['把睡前屏幕时间提前 30 分钟结束。'],
    clarifications: [],
    taskCandidates: [],
    taskUpdates: [],
    memoryDrafts: [],
  },
  error: null,
});

const createExecution = (proposal: AIActionProposal): AIActionExecution => ({
  id: `execution-${proposal.id}`,
  proposalId: proposal.id,
  executedAt: AI_CHAT_FIXTURE_NOW,
  executor: 'auto',
  commandName: proposal.toolName,
  resultSummary: '已执行',
  undoAvailable: true,
});

const REFLECTION_WINDOW = { weekStart: '2026-05-18', weekEnd: '2026-05-24' };

const createReflectionPack = (): WeeklyReflectionPack => ({
  weekStart: REFLECTION_WINDOW.weekStart,
  weekEnd: REFLECTION_WINDOW.weekEnd,
  coverage: {
    task: 1,
    focus: 0.5,
    sleep: 0.7,
    diet: 0.6,
    water: 0.4,
    habit: 0.3,
    journal: 0.5,
  },
  derivedFrom: ['tasks', 'journals'],
  taskSummary: '本周任务 3 项，完成 2 项',
  focusSummary: '本周专注 90 分钟',
  sleepSummary: '本周睡眠平均 7 小时',
  dietSummary: '本周饮食记录 5 天',
  waterSummary: '本周饮水达标 4 天',
  habitSummary: '本周习惯打卡 2 次',
  journalMeta: { count: 3, entries: [] },
  memoryCardTitles: [],
  lastWeek: null,
});

const createReflectionSuccess = (): AIReflectionLetterResponse => ({
  ok: true,
  error: null,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-test',
  surface: 'responses',
  readiness: 'green',
  generatedAt: AI_CHAT_FIXTURE_NOW,
  latencyMs: 1,
  message: 'ok',
  warnings: [],
  letter: {
    observations: [
      {
        dimension: 'task',
        text: '本周任务推进整体稳定。',
        dataStatus: 'sufficient',
        evidence: ['任务记录：完成 2/3 项'],
      },
    ],
    suggestedAction: { title: '下周尝试 23:30 前入睡' },
    lastWeekReviewComment: '',
    encouragement: '继续保持记录的习惯。',
  },
});

const createHarness = (overrides: {
  snapshot?: DBData;
  buildActionProposals?: ReturnType<typeof vi.fn>;
  parseInput?: ReturnType<typeof vi.fn>;
  coach?: ReturnType<typeof vi.fn>;
  freeformChat?: ReturnType<typeof vi.fn>;
  executeAIActionProposal?: ReturnType<typeof vi.fn>;
  runAIWebSearch?: ReturnType<typeof vi.fn>;
  omitRunAIWebSearch?: boolean;
  runReflection?: ReturnType<typeof vi.fn>;
  buildReflectionPack?: ReturnType<typeof vi.fn>;
  turnSink?: import('./aiChat/turnSink').AITurnSink;
  recallAnswer?: ReturnType<typeof vi.fn>;
  /** 回看检索命中的证据（缺省空 → 模板路径；F3 模型组织路径需注入）。 */
  recallMatchedEvidence?: Array<Record<string, unknown>>;
} = {}) => {
  const snapshot = overrides.snapshot ?? createAIChatScenarioSnapshot();
  const parseInput = overrides.parseInput ?? vi.fn(async () => createParseResult());
  const coach = overrides.coach ?? vi.fn(async () => createCoachResult());
  const freeformChat = overrides.freeformChat ?? vi.fn(async () => createFreeformChatResult());
  const buildContextPack = vi.fn(() => ({
    source: 'ai-assistant',
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    summary: '本地记录摘要',
    activeMemories: [],
    evidence: [
      {
        id: 'task-export-1',
        sourceType: 'task',
        sourceId: 'task-export-1',
        title: '统计页导出',
        summary: '推进较慢',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        excerpt: '统计页导出卡住',
      },
    ],
  }));
  const searchContextPack = vi.fn(() => ({
    query: 'query',
    answer: '上周拖延最多的是统计页导出。',
    summary: {
      confidence: 'high',
      confidenceLabel: '高',
      dominantSource: 'history-only',
      dominantSourceLabel: '历史记录',
      confirmedMemoryCount: 0,
      historyEvidenceCount: 1,
      citationCount: 1,
      rationale: '命中任务记录',
      boundaryHint: '仅供参考',
    },
    citations: [
      {
        evidenceId: 'task-export-1',
        label: '统计页导出',
        sourceType: 'task',
        sourceId: 'task-export-1',
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        excerpt: '统计页导出卡住',
      },
    ],
    matchedEvidence: overrides.recallMatchedEvidence ?? [],
  }));
  const recallAnswer = overrides.recallAnswer ?? vi.fn(async () => ({
    ok: true,
    replyText: '回看作答文本',
    reasoning: undefined,
  }));
  const executeAIActionProposal = overrides.executeAIActionProposal
    ?? vi.fn(async ({ proposal }: { proposal: AIActionProposal }) => ({
      proposal: {
        ...proposal,
        status: 'executed',
      },
      execution: createExecution(proposal),
    }));
  const runAIWebSearch = overrides.runAIWebSearch ?? vi.fn(async () => ({
    citations: [
      {
        evidenceId: 'web-1',
        label: 'Sleep Guide',
        sourceType: 'systemSummary',
        sourceId: 'https://example.com/sleep',
        excerpt: '固定起床时间有帮助。',
      },
    ],
    answer: '最新建议仍然强调固定作息。',
  }));
  const runReflection = overrides.runReflection ?? vi.fn(async () => createReflectionSuccess());
  const buildReflectionPack = overrides.buildReflectionPack
    ?? vi.fn(() => createReflectionPack());
  const orchestrator = createAIChatOrchestrator({
    parseInput,
    coach,
    freeformChat,
    recallAnswer,
    buildContextPack,
    searchContextPack,
    buildActionProposals: overrides.buildActionProposals,
    executeAIActionProposal,
    runReflection,
    buildReflectionPack,
    ...(overrides.omitRunAIWebSearch ? {} : { runAIWebSearch }),
    ...(overrides.turnSink ? { turnSink: overrides.turnSink } : {}),
    recallAnswer,
    createId: (() => {
      let index = 0;
      return () => {
        index += 1;
        return `chat-id-${index}`;
      };
    })(),
  });

  return {
    orchestrator,
    snapshot,
    parseInput,
    coach,
    freeformChat,
    recallAnswer,
    buildContextPack,
    searchContextPack,
    executeAIActionProposal,
    runAIWebSearch,
    runReflection,
    buildReflectionPack,
  };
};

const runTurn = (
  harness: ReturnType<typeof createHarness>,
  text: string,
  toolState = {
    localRecords: true,
    webSearch: false,
    knowledgeBase: false,
    mcp: false,
  },
) => harness.orchestrator.runAIChatTurn({
  sessionId: 'session-1',
  text,
  entry: ENTRY,
  snapshot: harness.snapshot,
  provider: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-test',
    enableStreaming: false,
  },
  runtimeSettings: RUNTIME_SETTINGS,
  toolState,
  activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
  weekRange: WEEK_RANGE,
  nowIso: AI_CHAT_FIXTURE_NOW,
});

const runTurnWithHistory = (
  harness: ReturnType<typeof createHarness>,
  text: string,
  chatHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
) => harness.orchestrator.runAIChatTurn({
  sessionId: 'session-1',
  text,
  entry: ENTRY,
  snapshot: harness.snapshot,
  provider: {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-test',
    enableStreaming: false,
  },
  runtimeSettings: RUNTIME_SETTINGS,
  toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
  activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
  weekRange: WEEK_RANGE,
  nowIso: AI_CHAT_FIXTURE_NOW,
  chatHistory,
});

const blockKinds = (result: Awaited<ReturnType<typeof runTurn>>) =>
  result.assistantMessage.blocks.map((block) => block.kind);

describe('aiChatOrchestrator 波次3C 路由边界与流式透传', () => {  const buildAutoProposal = (): AIActionProposal => ({
    id: 'proposal-auto-fail',
    sessionId: 'session-1',
    messageId: 'message-1',
    toolName: 'task.create',
    title: '新建测试任务',
    summary: '低风险自动执行',
    arguments: {},
    riskLevel: 'low',
    executionMode: 'auto',
    confidence: 0.95,
    targetRefs: [],
    createdAt: AI_CHAT_FIXTURE_NOW,
    status: 'pending',
  });

  it('routes 分析/够不够 phrasing to the advice branch (C11 词表补词)', async () => {
    const harness = createHarness();

    await runTurn(harness, '帮我分析下这样安排够不够');

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
  });

  it('routes 值不值/划算 phrasing to the advice branch', async () => {
    const harness = createHarness();

    await runTurn(harness, '这个网课值不值，买它划算吗');

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
  });

  it('routes 写作请求到 freeform 写作链路且不产候选 (C16)', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '帮我写一条请假消息');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text']);
    expect(result.proposals).toEqual([]);
  });

  it('keeps 写+任务 phrasing in capture (防劫持录入句式)', async () => {
    const harness = createHarness();

    await runTurn(harness, '写一条明天背单词的任务');

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('keeps 裸写 phrasing out of the writing branch', async () => {
    const harness = createHarness();

    // 裸「写」不是文本体裁，不得命中写作分支（落回 capture 兜底）。
    await runTurn(harness, '帮我写下今天的情况');

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
  });

  it('routes 再写一封/再来一封 to the weekly reflection branch (F16)', async () => {
    for (const text of ['再写一封', '再来一封', '帮我写封信复盘这周']) {
      const harness = createHarness();

      await runTurn(harness, text);

      expect(harness.runReflection).toHaveBeenCalledTimes(1);
      expect(harness.freeformChat).not.toHaveBeenCalled();
    }
  });

  it('keeps reflection trigger matching ahead of the writing branch', async () => {
    const harness = createHarness();

    // 「写封信」同时命中写作体裁词，但反思触发词判定在前，仍走周复盘链路。
    await runTurn(harness, '帮我写封信骂醒我');

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('converts coach candidates only when the request carries create/adjust intent (C11/C12)', async () => {
    const coachWithCandidates = vi.fn(async () => ({
      ...createCoachResult(),
      coached: {
        ...createCoachResult().coached,
        taskCandidates: [
          {
            title: '复习高数第二章',
            isDailyPlan: false,
          },
        ],
      },
    }));
    const harness = createHarness({ coach: coachWithCandidates });

    // 带建任务语义：候选转化为候选卡。
    const withIntent = await runTurn(harness, '帮我安排一个复习计划');
    expect(blockKinds(withIntent).includes('candidate-set')).toBe(true);

    // 纯建议请求：coach 候选不转化为候选卡（只保留建议文本）。
    const withoutIntent = await runTurn(harness, '帮我分析下最近的学习状态');
    expect(blockKinds(withoutIntent).includes('candidate-set')).toBe(false);
  });

  it('downgrades failed auto proposals to confirm (侧边栏#1 数据半边)', async () => {
    const failingExecutor = vi.fn(async () => {
      throw new Error('目标已被删除');
    });
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [buildAutoProposal()]),
      executeAIActionProposal: failingExecutor,
    });

    const result = await runTurn(harness, '新建一个测试任务');

    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].executionMode).toBe('confirm');
    expect(result.proposals[0].status).toBe('pending');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'warning')).toBe(true);
  });

  it('forwards runId/onDelta to the freeform fallback client call (流式透传)', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    const events: Array<{ kind: string; payload: string }> = [];
    await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '你好',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: true,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
      runId: 'run-test-1',
      onDelta: (event) => events.push({ kind: event.kind, payload: event.payload }),
    });

    // 轮次启动状态事件先行；freeform 调用携带流式选项。
    expect(events[0]).toMatchObject({ kind: 'status' });
    const freeformCall = harness.freeformChat.mock.calls[0];
    expect(freeformCall[1]).toEqual({
      runId: 'run-test-1',
      onDelta: expect.any(Function),
    });
  });
});

describe('aiChatOrchestrator 结构化链路流式过滤与 parse 上下文（流式#3 / 能力#6）', () => {
  const runStreamingTurn = (
    harness: ReturnType<typeof createHarness>,
    text: string,
    events: Array<{ kind: string; payload: string }>,
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: true,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    runId: 'run-filter-1',
    onDelta: (event) => events.push({ kind: event.kind, payload: event.payload }),
  });

  /** 让结构化链路 client mock 同时发出 text-delta 与 reasoning-delta。 */
  const emitBothDeltas = <T,>(result: T) => vi.fn(async (_input: unknown, options?: {
    onDelta?: (event: { kind: string; payload: string }) => void;
  }) => {
    options?.onDelta?.({ kind: 'text-delta', payload: 'RAW-JSON-FRAGMENT' });
    options?.onDelta?.({ kind: 'reasoning-delta', payload: '结构化思考增量' });
    return result;
  }) as unknown as ReturnType<typeof vi.fn>;

  it('filters text-delta out of the coach (advice) stream while reasoning passes through', async () => {
    const harness = createHarness({ coach: emitBothDeltas(createCoachResult()) as never });

    const events: Array<{ kind: string; payload: string }> = [];
    await runStreamingTurn(harness, '帮我分析下这样安排够不够', events);

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.kind === 'text-delta')).toBe(false);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'reasoning-delta', payload: '结构化思考增量' }),
    ]));
  });

  it('filters text-delta out of the capture (parseInput) stream', async () => {
    const harness = createHarness({ parseInput: emitBothDeltas(createParseResult()) as never });

    const events: Array<{ kind: string; payload: string }> = [];
    await runStreamingTurn(harness, '今天中午吃了鸡胸肉沙拉。', events);

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.kind === 'text-delta')).toBe(false);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'reasoning-delta', payload: '结构化思考增量' }),
    ]));
  });

  it('filters text-delta out of the weekly reflection stream', async () => {
    const harness = createHarness({
      runReflection: emitBothDeltas(createReflectionSuccess()) as never,
    });

    const events: Array<{ kind: string; payload: string }> = [];
    await runStreamingTurn(harness, '帮我写封信复盘这周', events);

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.kind === 'text-delta')).toBe(false);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'reasoning-delta', payload: '结构化思考增量' }),
    ]));
  });

  it('keeps freeform text-delta passthrough untouched', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
      freeformChat: emitBothDeltas(createFreeformChatResult()) as never,
    });

    const events: Array<{ kind: string; payload: string }> = [];
    await runStreamingTurn(harness, '你好', events);

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'text-delta', payload: 'RAW-JSON-FRAGMENT' }),
      expect.objectContaining({ kind: 'reasoning-delta', payload: '结构化思考增量' }),
    ]));
  });

  it('fills weekStartDate/weekEndDate/dailyWaterGoal/recentWellnessDigest in the chat parse context (能力#6)', async () => {
    const snapshot = {
      ...createAIChatScenarioSnapshot(),
      settings: {
        diet: { dailyWaterGoal: 1500 },
      },
    };
    const harness = createHarness({ snapshot: snapshot as never });

    await runTurn(harness, '今天中午吃了鸡胸肉沙拉。');

    const parseContext = (harness.parseInput.mock.calls[0][0] as { context: {
      weekStartDate?: string;
      weekEndDate?: string;
      dailyWaterGoal?: number;
      recentWellnessDigest?: string;
    } }).context;
    expect(parseContext.weekStartDate).toBe(WEEK_RANGE.start);
    expect(parseContext.weekEndDate).toBe(WEEK_RANGE.end);
    expect(parseContext.dailyWaterGoal).toBe(1500);
    expect(typeof parseContext.recentWellnessDigest).toBe('string');
    expect((parseContext.recentWellnessDigest ?? '').length).toBeGreaterThan(0);
    // 三段概览与每日总结页路径同源（睡眠/饮水/饮食 summarize*）。
    expect(parseContext.recentWellnessDigest).toContain('概览');
  });

  it('normalizes main-process web-search citations to the web source type (侧边栏#3)', async () => {
    const harness = createHarness();

    const result = await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '最新科技新闻',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: {
        localRecords: false,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    // harness 的搜索桩返回 sourceType 'systemSummary'（主进程历史载荷形态），
    // 编排层归一为 'web' 后才进 citations 块。
    const citationsBlock = result.assistantMessage.blocks.find((block) => block.kind === 'citations');
    expect(citationsBlock).toBeDefined();
    if (citationsBlock?.kind === 'citations') {
      expect(citationsBlock.citations.length).toBeGreaterThan(0);
      for (const citation of citationsBlock.citations) {
        expect(citation.sourceType).toBe('web');
      }
    }
  });
});

describe('aiChatOrchestrator', () => {
  it('returns text and citations for recall-style questions', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '我上周哪些任务拖延最多？');

    expect(blockKinds(result)).toEqual(['text', 'citations']);
    expect(harness.buildContextPack).toHaveBeenCalled();
    expect(harness.searchContextPack).toHaveBeenCalled();
  });

  it('answers factual local-record questions through the read-only query layer', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '今天有什么任务？');

    expect(blockKinds(result)).toEqual(['text']);
    expect(result.assistantMessage.text).toContain('任务');
    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(harness.executeAIActionProposal).not.toHaveBeenCalled();
  });

  it('calls parse client and returns candidate-set for capture input', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '今天中午吃了鸡胸肉沙拉。');

    expect(harness.parseInput).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'candidate-set']);
  });

  it('calls coach and returns narrative analysis for advice input', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '最近睡眠怎么样，有什么建议？');

    expect(harness.coach).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'analysis-summary', 'citations']);
  });

  it('returns action proposal and execution status for auto-safe task updates', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '把统计页导出从今天改到明天');

    expect(blockKinds(result)).toEqual(['text', 'action-proposal', 'execution-status']);
    expect(result.proposals[0]).toMatchObject({
      toolName: 'task.updateFields',
      executionMode: 'auto',
    });
    expect(harness.executeAIActionProposal).toHaveBeenCalled();
  });

  it('does not execute medium-risk proposals', async () => {
    const mediumProposal: AIActionProposal = {
      id: 'proposal-medium',
      sessionId: 'session-1',
      messageId: 'message-1',
      toolName: 'task.updateFields',
      title: '调整任务',
      summary: '中风险调整',
      arguments: {},
      riskLevel: 'medium',
      executionMode: 'confirm',
      confidence: 0.9,
      targetRefs: [],
      createdAt: AI_CHAT_FIXTURE_NOW,
      status: 'pending',
    };
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [mediumProposal]),
    });

    const result = await runTurn(harness, '把任务改一下');

    expect(blockKinds(result)).toEqual(['text', 'action-proposal']);
    expect(harness.executeAIActionProposal).not.toHaveBeenCalled();
  });

  it('returns clarification for ambiguous proposals', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '把统计导出改到明天');

    expect(blockKinds(result)).toEqual(['text', 'clarification']);
  });

  it('keeps narrative text before operational blocks', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '把统计页导出从今天改到明天');

    expect(result.assistantMessage.blocks[0]?.kind).toBe('text');
  });

  it('uses web search only when enabled', async () => {
    const harness = createHarness();

    await runTurn(harness, '查一下最新睡眠建议');
    expect(harness.runAIWebSearch).not.toHaveBeenCalled();

    await runTurn(harness, '查一下最新睡眠建议', {
      localRecords: false,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });
    expect(harness.runAIWebSearch).toHaveBeenCalledTimes(1);
  });

  it('requires consent before sending local record snippets to external search', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '结合我最近的记录，查一下最新的睡眠建议。', {
      localRecords: true,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });

    expect(harness.runAIWebSearch).not.toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'clarification']);
  });

  it('creates a failed assistant message without losing the user message on provider failure', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => {
        throw new Error('provider down');
      }),
    });

    const result = await runTurn(harness, '今天写了记录');

    expect(result.userMessage).toMatchObject({
      role: 'user',
      text: '今天写了记录',
    });
    expect(result.assistantMessage).toMatchObject({
      role: 'assistant',
      status: 'failed',
    });
    expect(blockKinds(result)).toEqual(['warning']);
  });

  it('covers canonical scenario fixture block kinds', async () => {
    const harness = createHarness();

    for (const scenario of AI_CHAT_SCENARIO_MATRIX) {
      const result = await runTurn(harness, scenario.input, {
        localRecords: true,
        webSearch: scenario.name === 'external-search-consent',
        knowledgeBase: false,
        mcp: false,
      });

      expect(blockKinds(result)).toEqual(scenario.expectedBlockKinds);
    }
  });

  it('generates a weekly reflection letter with an action proposal for the reflection command', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '帮我做本周复盘');

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
    expect(harness.buildReflectionPack).toHaveBeenCalledWith(
      harness.snapshot,
      expect.objectContaining({ weekStart: '2026-05-18', weekEnd: '2026-05-24' }),
    );
    expect(blockKinds(result)).toEqual(['text', 'reflection-letter', 'action-proposal']);
    expect(result.reflectionLetter).toMatchObject({
      id: 'chat-id-1',
      weekStart: '2026-05-18',
      weekEnd: '2026-05-24',
      suggestedAction: { title: '下周尝试 23:30 前入睡' },
    });
    expect(result.reflectionLetter?.aiOperationDigest).toBeDefined();
    expect(result.reflectionLetter?.lastWeekReview).toBeUndefined();
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({
      id: 'reflection-action:chat-id-1',
      sessionId: 'session-1',
      messageId: 'assistant-message-pending',
      toolName: 'task.create',
      executionMode: 'confirm',
    });
    expect(result.proposals[0].arguments).toMatchObject({
      title: '下周尝试 23:30 前入睡',
      planDate: '2026-05-25',
    });
  });

  it('passes the consented journal excerpt choice into the reflection pack', async () => {
    const harness = createHarness();

    await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '帮我做本周复盘',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      reflectionOptions: { includeJournalExcerpts: true },
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(harness.buildReflectionPack).toHaveBeenCalledWith(
      harness.snapshot,
      expect.objectContaining({ includeJournalExcerpts: true }),
    );
  });

  it('passes user-requested domain exclusions into the reflection pack', async () => {
    const harness = createHarness();

    await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '写本周反思信，别提我的饮食',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(harness.buildReflectionPack).toHaveBeenCalledWith(
      harness.snapshot,
      expect.objectContaining({ excludedDomains: ['diet', 'water'] }),
    );
  });

  it('returns a text-only turn when the reflection generation fails', async () => {
    const harness = createHarness({
      runReflection: vi.fn(async () => ({
        ok: false,
        error: { code: 'invalid-json', retryable: true, message: '模型返回异常' },
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-test',
        surface: 'responses',
        readiness: 'green',
        generatedAt: AI_CHAT_FIXTURE_NOW,
        latencyMs: 1,
        message: '模型返回异常',
        warnings: [],
        letter: {
          observations: [],
          suggestedAction: { title: '' },
          lastWeekReviewComment: '',
          encouragement: '',
        },
      }) as AIReflectionLetterResponse),
    });

    const result = await runTurn(harness, '帮我做本周复盘');

    expect(blockKinds(result)).toEqual(['text']);
    expect(result.reflectionLetter).toBeUndefined();
    expect(result.proposals).toHaveLength(0);
  });

  it('keeps regular advice questions away from the reflection branch', async () => {
    const harness = createHarness();

    await runTurn(harness, '最近睡眠怎么样，有什么建议？');

    expect(harness.runReflection).not.toHaveBeenCalled();
    expect(harness.coach).toHaveBeenCalledTimes(1);
  });

  it('escalates empty capture results to freeform chat without a candidate card', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    const result = await runTurn(harness, '你好');

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(blockKinds(result)).toEqual(['text']);
    expect(result.assistantMessage.text).toBe('你好呀，我在。今天想聊点什么，或者要记录点什么？');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(false);
  });

  it('treats empty-shell drafts as no candidates and escalates to freeform chat', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dailySummaryDraft: { appendText: '' },
          weeklyReviewDraft: { contentAppend: '', nextWeekPlanAppend: '' },
        },
      })),
    });

    const result = await runTurn(harness, '帮我把我的数据导出发到邮箱');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(false);
    expect(result.assistantMessage.text).not.toContain('整理成候选项');
  });

  it('keeps a visibility-only empty draft as a candidate card without escalating to freeform', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dailySummaryDraft: { appendText: '', showInLibrary: false },
        },
      })),
      freeformChat: vi.fn(),
    });

    const result = await runTurn(harness, '把今天那条日记隐藏');

    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(true);
  });

  it('still shows the candidate card when only a real draft appendText is present', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dailySummaryDraft: { appendText: '## 今日记录\n- 完成了高数作业' },
        },
      })),
      freeformChat: vi.fn(),
    });

    const result = await runTurn(harness, '记一下:今天完成了高数作业');

    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(true);
  });

  it('passes session chat history to the freeform chat fallback', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '继续聊',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      chatHistory: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好呀。' },
      ],
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(harness.freeformChat).toHaveBeenCalledWith(expect.objectContaining({
      input: '继续聊',
      history: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好呀。' },
      ],
    }), undefined);
  });

  it('falls back to parse clarifications when freeform chat fails on empty capture', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          clarifications: ['请提供更多细节，比如今天的学习情况或计划。'],
        },
      })),
      freeformChat: vi.fn(async () => {
        throw new Error('provider down');
      }),
    });

    const result = await runTurn(harness, '嗯');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(blockKinds(result)).toEqual(['text']);
    expect(result.assistantMessage.text).toBe('请提供更多细节，比如今天的学习情况或计划。');
  });

  it('returns an honest notice when both capture and freeform chat produce nothing', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
      freeformChat: vi.fn(async () => ({
        ...createFreeformChatResult(),
        ok: false,
        replyText: '',
        error: { code: 'timeout', retryable: true, message: '对话生成超时' },
      })),
    });

    const result = await runTurn(harness, '在吗');

    expect(blockKinds(result)).toEqual(['text']);
    expect(result.assistantMessage.text).toContain('没有整理出可确认的内容');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(false);
  });

  it('keeps parse error messages clean without a candidate card', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        ok: false,
        message: '解析超时',
        error: { code: 'timeout', retryable: true, message: '解析超时' },
      })),
    });

    const result = await runTurn(harness, '今天写了记录');

    expect(blockKinds(result)).toEqual(['text']);
    expect(result.assistantMessage.text).toBe('解析超时');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(false);
  });

  it('shows clarification questions without a candidate card when capture has no candidates', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          clarificationQuestions: [
            {
              id: 'clarify-1',
              question: '想记录成任务还是总结？',
              selectionMode: 'single',
              options: [
                { id: 'task', label: '任务', contextAppend: '记录成任务' },
                { id: 'summary', label: '总结', contextAppend: '记录成总结' },
              ],
            },
          ],
        },
      })),
    });

    const result = await runTurn(harness, '记一下这件事');

    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'clarification']);
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(false);
  });

  it('routes last-record questions to local recall instead of capture', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    const result = await runTurn(harness, '上次有记录是哪天');

    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(harness.searchContextPack).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'citations']);
  });

  // 2026-11-11 R7：记录密度问句必须走确定性 local-query 直答，不能再落 freeform
  // （此前 freeform 系统提示词声明「看不到本地记录」，答不出真实日期）。
  it('answers record-density questions from local aggregation instead of freeform', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    const result = await runTurn(harness, '我最近一次记录比较多的日期是什么');

    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(harness.searchContextPack).not.toHaveBeenCalled();
    expect(result.routeId).toBe('local-query');
    expect(result.assistantMessage.text).toMatch(/记录最多|没有找到任何本地记录/u);
  });

  it('admits web search is not configured when the search service is absent', async () => {
    const harness = createHarness({ omitRunAIWebSearch: true });

    const result = await runTurn(harness, '搜索一下番茄工作法的最新实践', {
      localRecords: false,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });

    expect(result.assistantMessage.text).toContain('联网搜索还没有就绪');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'citations')).toBe(false);
  });

  it('admits web search is unavailable instead of faking a completed search', async () => {
    const harness = createHarness({
      runAIWebSearch: vi.fn(async () => ({
        status: 'unavailable' as const,
        answer: '',
        citations: [],
      })),
    });

    const result = await runTurn(harness, '搜索一下番茄工作法的最新实践', {
      localRecords: false,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });

    expect(result.assistantMessage.text).toContain('联网搜索还没有就绪');
    expect(result.assistantMessage.text).not.toContain('已完成联网搜索');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'citations')).toBe(false);
  });

  it('routes spoken reflection requests to the weekly reflection branch', async () => {
    for (const text of ['生成本周反思信', '复盘一下我这周', '只复盘学习，别提吃饭睡觉', '这周表现很糟，写封信骂醒我']) {
      const harness = createHarness();

      await runTurn(harness, text);

      expect(harness.runReflection).toHaveBeenCalledTimes(1);
      expect(harness.parseInput).not.toHaveBeenCalled();
    }
  });

  it('keeps weekly-review write-back requests out of the recall branch', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });

    const result = await runTurn(harness, '对了上周的周回顾帮我补一句：那周其实挺充实的');

    expect(harness.searchContextPack).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'candidate-set']);
  });

  it('routes composite capture input containing 记得 to capture instead of recall', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });

    const result = await runTurn(harness, '明早记得去银行办事；中午吃的火锅，有点腻');

    expect(harness.searchContextPack).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'candidate-set']);
  });

  it('treats deadline phrasing like 25号之前 as capture instead of recall', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });

    const result = await runTurn(harness, '25号之前把房租交了');

    expect(harness.searchContextPack).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text', 'candidate-set']);
  });

  it('keeps bounded recall phrasing in the recall branch', async () => {
    // 「我上周花销多少？」「上周三我吃了什么？」自 P2-3 起改为本地事实查询
    // 精确锚定（见 anchored past-week queries 用例），不再进入 recall。
    for (const text of ['上上周我干了啥', '这学期哪门课的任务最多？']) {
      const harness = createHarness();

      await runTurn(harness, text);

      expect(harness.searchContextPack).toHaveBeenCalledTimes(1);
      expect(harness.parseInput).not.toHaveBeenCalled();
    }
  });

  it('routes anchored past-week fact questions to the local query branch', async () => {
    for (const text of ['我上周花销多少？', '上周三我吃了什么？']) {
      const harness = createHarness();

      const result = await runTurn(harness, text);

      expect(harness.searchContextPack).not.toHaveBeenCalled();
      expect(harness.parseInput).not.toHaveBeenCalled();
      expect(blockKinds(result)).toEqual(['text']);
    }
  });

  it('sends opinion questions without recall cues to freeform chat instead of recall', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    const result = await runTurn(harness, '你觉得我这学期能拿奖学金吗？');

    expect(harness.searchContextPack).not.toHaveBeenCalled();
    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(blockKinds(result)).toEqual(['text']);
  });

  it('routes adjustment and priority requests to the advice branch', async () => {
    for (const text of ['最近总是熬夜，怎么调整？', '这周任务太多了，帮我排一下优先级']) {
      const harness = createHarness();

      const result = await runTurn(harness, text);

      expect(harness.coach).toHaveBeenCalledTimes(1);
      expect(harness.runReflection).not.toHaveBeenCalled();
      expect(blockKinds(result)).toContain('analysis-summary');
    }
  });
});

describe('aiChatOrchestrator P2-3: capture task update to proposal conversion', () => {
  const createUpdateParseResult = (
    taskUpdates: Array<Record<string, unknown>>,
  ) => ({
    ...createParseResult(),
    parsed: {
      ...createEmptyAIAssistantParsePayload(),
      taskUpdates,
    },
  });

  it('upgrades a uniquely-matched update into an auto-executed proposal and keeps the candidate', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => []),
      parseInput: vi.fn(async () => createUpdateParseResult([
        { targetHint: '统计页导出', planDate: '2026-05-25' },
      ])),
    });

    const result = await runTurn(harness, '把统计页导出改到明天');

    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].toolName).toBe('task.updateFields');
    expect(result.proposals[0].targetRefs).toHaveLength(1);
    expect(result.proposals[0].targetRefs[0].label).toBe('统计页导出');
    expect(result.executions).toHaveLength(1);
    const kinds = blockKinds(result);
    expect(kinds).toContain('action-proposal');
    expect(kinds).toContain('execution-status');
    expect(kinds).toContain('candidate-set');
    const candidateBlock = result.assistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );
    expect(candidateBlock && candidateBlock.kind === 'candidate-set'
      ? candidateBlock.payload.taskUpdates
      : []).toHaveLength(1);
  });

  it('keeps ambiguous or weak-target updates as candidates only', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => []),
      parseInput: vi.fn(async () => createUpdateParseResult([
        { targetHint: '统计', planDate: '2026-05-25' },
        { targetHint: '日语课', planDate: '2026-05-29' },
      ])),
    });

    const result = await runTurn(harness, '统计改到明天，日语课改到周五');

    expect(result.proposals).toEqual([]);
    expect(result.executions).toEqual([]);
    expect(blockKinds(result)).not.toContain('action-proposal');
    expect(blockKinds(result)).toContain('candidate-set');
    const candidateBlock = result.assistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );
    expect(candidateBlock && candidateBlock.kind === 'candidate-set'
      ? candidateBlock.payload.taskUpdates
      : []).toHaveLength(2);
  });
});

describe('aiChatOrchestrator P2 收口遗留治理: recall date range wiring', () => {
  it('passes the resolved past-week range into the context pack search for anchored recall questions', async () => {
    const harness = createHarness();

    await runTurn(harness, '上上周我干了啥');

    expect(harness.searchContextPack).toHaveBeenCalledTimes(1);
    const call = harness.searchContextPack.mock.calls[0];
    expect(call[2]).toEqual({
      dateRange: {
        label: '上上周',
        start: '2026-05-04',
        end: '2026-05-10',
      },
    });
  });

  it('keeps unanchored recall questions on the full-context search path', async () => {
    const harness = createHarness();

    await runTurn(harness, '这学期哪门课的任务最多？');

    expect(harness.searchContextPack).toHaveBeenCalledTimes(1);
    const call = harness.searchContextPack.mock.calls[0];
    expect(call[2]).toBeUndefined();
  });

  it('passes the resolved month range into the context pack search（2026-11-17 FM8）', async () => {
    const harness = createHarness();

    await runTurn(harness, '上个月我干了什么');

    expect(harness.searchContextPack).toHaveBeenCalledTimes(1);
    const call = harness.searchContextPack.mock.calls[0];
    expect(call[2]).toEqual({
      dateRange: {
        label: '上月',
        start: '2026-04-01',
        end: '2026-04-30',
      },
    });
  });

  it('passes the resolved past single-day range into the context pack search（FM1 单日）', async () => {
    const harness = createHarness();

    // 「发生了什么」类问法已被当日回顾直答先接走（确定性更优）；此处用直答
    // 覆盖不到的「有什么事」形态验证回看链路的单日区间透传。
    await runTurn(harness, '3月12日那天有什么事');

    expect(harness.searchContextPack).toHaveBeenCalledTimes(1);
    const call = harness.searchContextPack.mock.calls[0];
    expect(call[2]).toEqual({
      dateRange: {
        label: '当日',
        start: '2026-03-12',
        end: '2026-03-12',
      },
    });
  });
});

describe('aiChatOrchestrator 澄清入口统一: capture clarification states', () => {
  const structuredQuestion = {
    id: 'return-date',
    question: '请问返校的具体日期是哪一天？',
    selectionMode: 'single' as const,
    options: [
      { id: 'd1', label: '3月1日', contextAppend: '3月1日' },
      { id: 'd2', label: '3月10日', contextAppend: '3月10日' },
    ],
  };

  it('returns parse clarification states when capture has only clarification questions', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => []),
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          clarificationQuestions: [structuredQuestion],
        },
      })),
    });

    const result = await runTurn(harness, '明年3月初返校');

    expect(result.clarifications).toHaveLength(1);
    expect(result.clarifications[0]).toMatchObject({
      kind: 'field-missing',
      status: 'pending',
      allowFreeform: true,
    });
    expect(result.clarifications[0].question.id).toBe('return-date');
    expect(blockKinds(result)).toContain('clarification');
    expect(blockKinds(result)).not.toContain('candidate-set');
  });

  it('attaches parse clarification states alongside candidates', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => []),
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          tasks: [{ title: '返校', isDailyPlan: false }],
          clarificationQuestions: [structuredQuestion],
        },
      })),
    });

    const result = await runTurn(harness, '明年3月初返校，帮我记一下');

    expect(result.clarifications).toHaveLength(1);
    expect(result.clarifications[0].question.id).toBe('return-date');
    expect(blockKinds(result)).toContain('candidate-set');
  });
});

describe('aiChatOrchestrator 工作过程：思考内容与工具调用', () => {
  it('capture 成功路径把 parse 思考内容前置为 thinking 块', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        reasoning: '整理候选前的思考',
      })),
    });

    const result = await runTurn(harness, '25号之前把房租交了');

    expect(blockKinds(result)).toEqual(['thinking', 'text', 'candidate-set']);
    const thinkingBlock = result.assistantMessage.blocks.find((block) => block.kind === 'thinking');
    expect(thinkingBlock).toMatchObject({ kind: 'thinking', text: '整理候选前的思考' });
    // 复制用的 message.text 只取正文 text 块，思考内容不进入。
    expect(result.assistantMessage.text).not.toContain('整理候选前的思考');
  });

  it('freeform 对话兜底携带思考内容时同样前置 thinking 块', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
      freeformChat: vi.fn(async () => ({
        ...createFreeformChatResult(),
        reasoning: '对话前的思考',
      })),
    });

    const result = await runTurn(harness, '你觉得我这学期能拿奖学金吗？');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(blockKinds(result)).toEqual(['thinking', 'text']);
    const thinkingBlock = result.assistantMessage.blocks.find((block) => block.kind === 'thinking');
    expect(thinkingBlock).toMatchObject({ text: '对话前的思考' });
  });

  it('建议流程把 coach 思考内容放在分析摘要之前', async () => {
    const harness = createHarness({
      coach: vi.fn(async () => ({
        ...createCoachResult(),
        reasoning: '建议前的思考',
      })),
    });

    const result = await runTurn(harness, '最近总是熬夜，怎么调整？');

    expect(blockKinds(result)).toEqual(['thinking', 'text', 'analysis-summary', 'citations']);
  });

  it('周复盘流程把反思信思考内容放在首位', async () => {
    const harness = createHarness({
      runReflection: vi.fn(async () => ({
        ...createReflectionSuccess(),
        reasoning: '复盘前的思考',
      })),
    });

    const result = await runTurn(harness, '生成本周反思信');

    expect(blockKinds(result)).toEqual(['thinking', 'text', 'reflection-letter', 'action-proposal']);
  });

  it('联网搜索成功时产出真实的工具调用块', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '搜索一下番茄工作法的最新实践', {
      localRecords: false,
      webSearch: true,
      knowledgeBase: false,
      mcp: false,
    });

    expect(blockKinds(result)).toEqual(['tool-call', 'text', 'citations']);
    const toolCallBlock = result.assistantMessage.blocks.find((block) => block.kind === 'tool-call');
    if (toolCallBlock?.kind !== 'tool-call') {
      throw new Error('expected tool-call block');
    }
    expect(toolCallBlock.toolCalls).toHaveLength(1);
    expect(toolCallBlock.toolCalls[0]).toMatchObject({
      toolName: '联网搜索',
      status: 'succeeded',
      argumentSummary: '搜索一下番茄工作法的最新实践',
      resultSummary: '1 条来源',
      externalDataUsed: true,
    });
  });

  it('超长思考内容按上限截断并追加尾注', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        reasoning: '思'.repeat(9000),
      })),
    });

    const result = await runTurn(harness, '25号之前把房租交了');

    const thinkingBlock = result.assistantMessage.blocks.find((block) => block.kind === 'thinking');
    if (thinkingBlock?.kind !== 'thinking') {
      throw new Error('expected thinking block');
    }
    expect(thinkingBlock.text.endsWith('……（思考内容过长，已截断）')).toBe(true);
    expect(thinkingBlock.text.length).toBeLessThan(9000);
  });

  it('无思考内容时不产出 thinking 块（现状回退）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });

    const result = await runTurn(harness, '25号之前把房租交了');

    expect(blockKinds(result)).toEqual(['text', 'candidate-set']);
  });
});

describe('aiChatOrchestrator v3 批次1：coach 门收窄、情绪倾诉路由与星期矛盾澄清', () => {
  it('keeps pure advice phrasing out of the coach candidate gate (C23)', async () => {
    const coachWithCandidates = vi.fn(async () => ({
      ...createCoachResult(),
      coached: {
        ...createCoachResult().coached,
        taskCandidates: [
          { title: '复习数据库作业错题', isDailyPlan: false },
        ],
      },
    }));
    const harness = createHarness({ coach: coachWithCandidates });

    // 「怎么安排」是咨询语气，不触发候选转化（C23）。
    const advice = await runTurn(harness, '帮我分析下这周的专注情况，顺便说说下周怎么安排');
    expect(blockKinds(advice).includes('candidate-set')).toBe(false);

    // 「帮我安排」仍是建任务语义，保留转化（C11/C12 既有口径不回归）。
    const withIntent = await runTurn(harness, '帮我安排一个复习计划');
    expect(blockKinds(withIntent).includes('candidate-set')).toBe(true);
  });

  it('routes pure emotional support to freeform conversation without candidates (C19)', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '老师，我这次期中考砸了，感觉整个人都不好了，能跟我说说话吗');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(harness.coach).not.toHaveBeenCalled();
    expect(blockKinds(result)).toEqual(['text']);
    expect(result.proposals).toEqual([]);
  });

  it('keeps explicit record intent out of the emotional support route', async () => {
    const harness = createHarness();

    // 记录动词在场：仍走 capture（明确要记录）。
    await runTurn(harness, '记一下，今天考砸了很难受');

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('falls back to capture when freeform is unavailable for emotional support', async () => {
    const harness = createHarness({
      freeformChat: vi.fn(async () => ({ ...createFreeformChatResult(), ok: false, replyText: '' })),
    });

    await runTurn(harness, '最近压力好大，能陪我聊聊吗');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).toHaveBeenCalledTimes(1);
  });

  it('injects a today-weekday conflict clarification in capture (R43)', async () => {
    const harness = createHarness();

    // 夹具锚点 2026-05-24 为周日：声称「今天周一」构成矛盾。
    const result = await runTurn(harness, '今天周一，我去了趟医院');

    const clarificationBlocks = result.assistantMessage.blocks.filter((block) => block.kind === 'clarification');
    expect(clarificationBlocks.length).toBe(1);
    const questionText = JSON.stringify(clarificationBlocks);
    expect(questionText).toContain('周一');
    expect(questionText).toContain('周日');
    expect(result.clarifications.length).toBe(1);
    expect(result.clarifications[0].question.options.length).toBeGreaterThanOrEqual(2);
  });

  it('does not inject the weekday clarification for matching or non-today claims', async () => {
    // 声称与实际一致（今天周日 @ 周日锚点）：无澄清。
    const matched = createHarness();
    const matchedResult = await runTurn(matched, '今天周日，我去爬了山');
    expect(matchedResult.clarifications.length).toBe(0);

    // 非今天引用（这周X）：不触发。
    const other = createHarness();
    const otherResult = await runTurn(other, '这周三下午去趟邮局');
    expect(otherResult.clarifications.length).toBe(0);
  });
});

// v3 批次2：多轮历史接线（MT02）、重写一封路由（MT04）、写作词表（C22）、coach 今日饮水（C20）。
describe('v3 批次2：多轮上下文与 coach 证据注入', () => {
  const runTurnWith = async (
    harness: ReturnType<typeof createHarness>,
    text: string,
    extra: Partial<Parameters<ReturnType<typeof createAIChatOrchestrator>['runAIChatTurn']>[0]> = {},
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    ...extra,
  });

  it('MT02：handleCapture 把会话历史裁到末 6 条透传给 parseInput', async () => {
    const harness = createHarness();
    const history = Array.from({ length: 9 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `历史消息 ${index}`,
    }));

    await runTurnWith(harness, '把其中截止最晚的那个推到下周一', { chatHistory: history });

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    const payload = harness.parseInput.mock.calls[0][0];
    expect(payload.chatHistory).toHaveLength(6);
    expect(payload.chatHistory?.[0]).toMatchObject({ content: '历史消息 3' });
    expect(payload.chatHistory?.[5]).toMatchObject({ content: '历史消息 8' });
  });

  it('MT04：「语气再严厉一点，重写一封」路由回周复盘引擎并透传 userRequest', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '语气再严厉一点，重写一封');

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(harness.runReflection.mock.calls[0][0])).toContain('语气再严厉一点');
  });

  it('MT04 守护：重写一封请假条仍走写作链路而不进周复盘', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '帮我重写一封给辅导员的请假条');

    expect(harness.runReflection).not.toHaveBeenCalled();
  });

  it('C22：「帮我写一段社团纳新自我介绍」命中写作链路（freeform 带写作约束）', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '帮我写一段社团纳新自我介绍，50 字以内，我是计算机专业的');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    const call = harness.freeformChat.mock.calls[0][0];
    expect(call.context.contextSummary).toContain('写作类文本');
  });

  it('C22 守护：「帮我介绍一下这个功能」不进写作链路', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '帮我介绍一下这个功能');

    const writingCall = harness.freeformChat.mock.calls
      .find((call) => String(call[0]?.context?.contextSummary ?? '').includes('写作类文本'));
    expect(writingCall).toBeUndefined();
  });

  // 2026-11-11 R7：开放式记录类问法落到 freeform 时，上下文必须带按日聚合摘要，
  // 让对话层能引用真实日期与条数；非记录意图不注入（控制 token）。
  it('injects a local record-density digest into freeform context for record questions', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    await runTurnWith(harness, '我这段时间记录得多不多，帮我看看');

    expect(harness.freeformChat).toHaveBeenCalled();
    const call = harness.freeformChat.mock.calls[0][0];
    expect(call.context.contextSummary).toContain('本地记录摘要（应用实时统计，可直接引用）');
  });

  it('does not inject the record-density digest for unrelated chat', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createEmptyParseResult()),
    });

    await runTurnWith(harness, '陪我随便聊聊今天的心情');

    const recordCall = harness.freeformChat.mock.calls
      .find((call) => String(call[0]?.context?.contextSummary ?? '').includes('本地记录摘要'));
    expect(recordCall).toBeUndefined();
  });

  it('C20：handleAdvice 向 coach 传今日饮水确定性数据', async () => {
    const base = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...base,
        waterRecords: [
          {
            id: 'w-today',
            date: AI_CHAT_FIXTURE_ACTIVE_DATE,
            amount: 1200,
            goal: 2000,
            goalUpdatedAt: AI_CHAT_FIXTURE_NOW,
            intakes: [
              {
                intakeId: 'wi-1',
                time: '08:10',
                amount: 1200,
                createdAt: AI_CHAT_FIXTURE_NOW,
                updatedAt: AI_CHAT_FIXTURE_NOW,
                deletedAt: null,
              },
            ],
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
            deletedAt: null,
          },
        ],
      },
    });

    await runTurnWith(harness, '听说每天要喝够8杯水才健康，我这个量够不够？');

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(harness.coach.mock.calls[0][0].context.todayWater).toEqual({
      recordedMl: 1200,
      goalMl: 2000,
    });
  });
});

// v3 批次3：coach 当日专注/睡眠确定性注入（C23，照 C20 todayWater 同款模式）。
describe('v3 批次3：coach 当日专注/睡眠证据注入', () => {
  const runTurnWith = async (
    harness: ReturnType<typeof createHarness>,
    text: string,
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
  });

  it('C23：handleAdvice 向 coach 传当日专注有效时长求和与段数', async () => {
    const base = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...base,
        focusLogs: [
          {
            id: 'f-active',
            date: AI_CHAT_FIXTURE_ACTIVE_DATE,
            startTime: '14:00',
            endTime: '16:00',
            duration: 120,
            tag: '学习',
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
            deletedAt: null,
          },
          {
            id: 'f-deleted',
            date: AI_CHAT_FIXTURE_ACTIVE_DATE,
            startTime: '09:00',
            endTime: '10:00',
            duration: 60,
            tag: '学习',
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
            deletedAt: AI_CHAT_FIXTURE_NOW,
          },
        ],
      },
    });

    await runTurnWith(harness, '帮我分析下这周的专注情况，顺便说说下周怎么安排');

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(harness.coach.mock.calls[0][0].context.todayFocus).toEqual({
      totalMinutes: 120,
      sessionCount: 1,
    });
  });

  it('C23：handleAdvice 向 coach 传当日睡眠记录摘要', async () => {
    const base = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...base,
        sleepRecords: [
          {
            id: 's-today',
            date: AI_CHAT_FIXTURE_ACTIVE_DATE,
            bedTime: '23:20',
            wakeTime: '06:50',
            duration: 450,
            quality: 4,
            tags: [],
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
            deletedAt: null,
          },
        ],
      },
    });

    await runTurnWith(harness, '帮我分析下最近的作息');

    expect(harness.coach.mock.calls[0][0].context.todaySleep).toEqual({
      bedTime: '23:20',
      wakeTime: '06:50',
      durationMinutes: 450,
      quality: 4,
    });
  });

  it('C23：当日无专注/睡眠记录时缺省不传', async () => {
    const base = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...base,
        focusLogs: [],
        sleepRecords: [],
      },
    });

    await runTurnWith(harness, '帮我分析下这周的专注情况');

    expect(harness.coach.mock.calls[0][0].context.todayFocus).toBeUndefined();
    expect(harness.coach.mock.calls[0][0].context.todaySleep).toBeUndefined();
  });
});

describe('v4 多轮专项:写作词表扩展与建议路由', () => {
  const runTurnWith = async (
    harness: ReturnType<typeof createHarness>,
    text: string,
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
  });

  it('MT15:「帮我写一段 50 字以内的周记开头」命中写作链路（freeform，不进 capture）', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '帮我写一段 50 字以内的周记开头，我是大三学生');

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
    const call = harness.freeformChat.mock.calls[0][0];
    expect(JSON.stringify(call)).toContain('周记开头');
  });

  it('MT15 守护:「帮我写一篇日记」仍走 capture（日记是记录意图，不进写作路由）', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '帮我写一篇日记，今天很累');

    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalledTimes(1);
  });

  it('MT10:「那明天我该专注多久合适」进建议链路（coach）而非事实查询', async () => {
    const harness = createHarness();

    await runTurnWith(harness, '那明天我该专注多久合适？');

    expect(harness.coach).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
  });
});

describe('高危速修 2026-10-28：复盘宾语守卫（H3）', () => {
  it.each([
    '帮我复盘一下这道数学题',
    '复盘一下这局棋',
    '别复盘周数据了，复盘一下这局棋哪里输了',
    '复盘一下这场比赛',
    '复盘一下这段代码哪里有 bug',
  ])('「%s」是对具体对象的复盘请求，不进周复盘链路（落 capture）', async (text) => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });

    const result = await runTurn(harness, text);

    expect(harness.runReflection).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'reflection-letter'))
      .toBe(false);
  });

  it.each([
    '复盘一下我这周',
    '帮我复盘一下这周的学习',
    '复盘周数据',
  ])('「%s」是周复盘请求，仍进周复盘链路', async (text) => {
    const harness = createHarness();

    await runTurn(harness, text);

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
  });

  it('「反思信/骂醒」语义足够强，不受宾语守卫影响', async () => {
    const harness = createHarness();

    await runTurn(harness, '这周状态很差，写封信骂醒我');

    expect(harness.runReflection).toHaveBeenCalledTimes(1);
  });
});

describe('高危速修 2026-10-28：外搜词收窄与本地查询直答（M3）', () => {
  it('「帮我查一下明天有什么课」问的是本地课表，由本地查询直答而非被外搜截胡', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '帮我查一下明天有什么课');

    expect(harness.runAIWebSearch).not.toHaveBeenCalled();
    expect(result.assistantMessage.text).not.toContain('联网搜索');
    expect(result.assistantMessage.text).toContain('课');
  });

  it('「查一下这周喝了多少水」问的是本地饮水记录，由本地查询直答', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '查一下这周喝了多少水');

    expect(harness.runAIWebSearch).not.toHaveBeenCalled();
    expect(result.assistantMessage.text).not.toContain('联网搜索');
  });

  it('泛词外搜意图在本地探测落空后仍走外搜（联网未开启时如实提示，与 W07 口径一致）', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '查一下明天天气，我明天要出门');

    expect(result.assistantMessage.text).toContain('联网搜索');
    expect(harness.parseInput).not.toHaveBeenCalled();
  });

  it('强外搜词在场时跳过本地探测：「搜索最新喝水指南」不被本地饮水分支反向截走', async () => {
    const harness = createHarness();

    const result = await runTurn(harness, '搜索最新喝水指南');

    expect(result.assistantMessage.text).toContain('联网搜索');
    expect(harness.parseInput).not.toHaveBeenCalled();
  });
});

describe('阶段 1（2026-10-28）：turnSink 回合事务收口（H1）', () => {
  const buildAutoProposal = (): AIActionProposal => ({
    id: 'proposal-turnsink-1',
    sessionId: 'session-1',
    messageId: 'assistant-message-pending',
    toolName: 'task.markStatus',
    title: '标记任务完成',
    summary: '低风险自动执行',
    arguments: { taskId: 'task-export-1', status: 'completed' },
    riskLevel: 'low',
    executionMode: 'auto',
    confidence: 0.95,
    targetRefs: [],
    createdAt: AI_CHAT_FIXTURE_NOW,
    status: 'pending',
  });

  it('自动执行的每条执行产生即经 turnSink 落库（执行记录最先落盘）', async () => {
    const recordExecution = vi.fn(async () => undefined);
    const recordProposal = vi.fn(async () => undefined);
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [buildAutoProposal()]),
      turnSink: {
        recordExecution,
        recordProposal,
        getFailures: () => [],
        retry: vi.fn(async () => []),
      },
    });

    const result = await runTurn(harness, '把统计页导出标记为完成');

    expect(result.executions).toHaveLength(1);
    expect(recordExecution).toHaveBeenCalledTimes(1);
    expect(recordExecution).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: 'proposal-turnsink-1' }),
    );
    expect(recordProposal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'proposal-turnsink-1' }),
    );
  });

  it('turnSink 落库失败不掀翻整轮（失败由 sink 记账，回合结果照常返回）', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [buildAutoProposal()]),
      turnSink: {
        recordExecution: vi.fn(async () => {
          throw new Error('db unavailable');
        }),
        recordProposal: vi.fn(async () => {
          throw new Error('db unavailable');
        }),
        getFailures: () => [],
        retry: vi.fn(async () => []),
      },
    });

    const result = await runTurn(harness, '把统计页导出标记为完成');

    expect(result.executions).toHaveLength(1);
    expect(result.assistantMessage.status).not.toBe('failed');
  });

  it('不注入 turnSink 时行为与现状完全一致（评测路径合同）', async () => {
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [buildAutoProposal()]),
    });

    const result = await runTurn(harness, '把统计页导出标记为完成');

    expect(result.executions).toHaveLength(1);
    expect(result.proposals).toHaveLength(1);
  });
});

// P4（会话级候选池）：S3 注入透传 + S4 本地确定性补全。
describe('阶段2 P4：候选池注入与空字段沿用', () => {
  const poolRef = {
    kind: 'tasks' as const,
    index: 0,
    payload: { title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false },
    summary: '新建任务「组会」，planDate=2026-05-26，startTime=09:00',
    createdAt: AI_CHAT_FIXTURE_NOW,
  };

  it('capture 把 recentCandidates 透传给 parseInput（S3）', async () => {
    const harness = createHarness();

    await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '改到十点半',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      recentCandidates: [poolRef],
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(harness.parseInput).toHaveBeenCalledWith(
      expect.objectContaining({
        recentCandidates: [poolRef],
      }),
      undefined,
    );
  });

  it('MT08 形状：taskUpdates 只改时间时空 planDate 从池沿用（S4，先偏移后沿用）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => {
        const base = createParseResult();
        base.parsed.taskUpdates = [
          { targetHint: '组会', startTime: '10:30' },
        ];
        base.parsed.tasks = [];
        return base;
      }),
    });

    const result = await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '组会改到十点半',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      recentCandidates: [poolRef],
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    const candidateBlock = result.assistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );
    expect(candidateBlock?.kind === 'candidate-set' && candidateBlock.payload.taskUpdates?.[0])
      .toMatchObject({
        targetHint: '组会',
        startTime: '10:30',
        planDate: '2026-05-26',
      });
  });

  it('池为空时候选字段零改动（S4 守护）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => {
        const base = createParseResult();
        base.parsed.taskUpdates = [
          { targetHint: '组会', startTime: '10:30' },
        ];
        base.parsed.tasks = [];
        return base;
      }),
    });

    const result = await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '组会改到十点半',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    const candidateBlock = result.assistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );
    expect(candidateBlock?.kind === 'candidate-set' && candidateBlock.payload.taskUpdates?.[0])
      .toMatchObject({ targetHint: '组会', startTime: '10:30' });
    expect(
      candidateBlock?.kind === 'candidate-set' && candidateBlock.payload.taskUpdates?.[0].planDate,
    ).toBeUndefined();
  });
});

// 阶段 3 R3：回合路由归属标注（additive）。
describe('阶段3 R3：runAIChatTurn 返回 routeId', () => {
  it.each([
    ['生成本周反思信', 'weekly-reflection'],
    ['搜索最新喝水指南', 'external-search-strong'],
    ['那明天我该专注多久合适？', 'advice'],
    ['上上周我干了啥', 'recall'],
    ['最近压力好大', 'emotional-support'],
  ])('「%s」命中路由 %s 并随结果返回', async (text, expectedRouteId) => {
    const harness = createHarness();
    const result = await runTurn(harness, text);
    expect(result.routeId).toBe(expectedRouteId);
  });

  it('不命中任何专用分支时归属 capture 兜底', async () => {
    const harness = createHarness();
    const result = await runTurn(harness, '帮我记录一个任务，明天上午十点开会');
    expect(result.routeId).toBe('capture');
  });
});

describe('包2 G4：capture 新建任务过去日期提示', () => {
  // 2026-11-10 S6 去重守卫（展示层）：habitCandidates 与现有习惯同名时出可见警告，
  // 确认层（confirmHabitCandidate）不会重复创建；无同名时不警告。
  it('habitCandidates 与现有习惯同名时追加重复警告块（S6）', async () => {
    const baseSnapshot = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...baseSnapshot,
        habits: [
          {
            id: 'h3', title: '背单词', type: 'count', goal: 50, unit: '个',
            frequency: { type: 'daily' }, timeOfDay: 'any', icon: 'Book', color: '#3b82f6',
            archived: false, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', deletedAt: null,
          },
        ],
      },
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          habitCandidates: [
            { title: '背单词', type: 'count', goal: 20, unit: '个', frequency: { type: 'weekly', days: [1, 2, 3, 4, 5] }, timeOfDay: 'morning' },
          ],
        },
      })),
    });

    const result = await runTurn(harness, '工作日每天早上背二十个单词');

    const warningBlock = result.assistantMessage.blocks.find((block) => block.kind === 'warning');
    expect(warningBlock).toBeDefined();
    if (warningBlock?.kind === 'warning') {
      expect(warningBlock.warnings[0]).toContain('已存在同名习惯');
      expect(warningBlock.warnings[0]).toContain('背单词');
    }
    expect(blockKinds(result)).toContain('candidate-set');
  });

  it('habitCandidates 无同名习惯时不追加重复警告块（S6 负向）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          habitCandidates: [
            { title: '冥想', type: 'time', goal: 10, unit: '分钟', frequency: { type: 'daily' }, timeOfDay: 'evening' },
          ],
        },
      })),
    });

    const result = await runTurn(harness, '想养成每天冥想十分钟的习惯');

    const warningBlock = result.assistantMessage.blocks.find((block) => block.kind === 'warning');
    if (warningBlock?.kind === 'warning') {
      expect(warningBlock.warnings.join('; ')).not.toContain('已存在同名习惯');
    }
    expect(blockKinds(result)).toContain('candidate-set');
  });

  it('候选日期在过去时追加警告块，不阻断候选卡', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          tasks: [{ title: '补记的周报', planDate: '2026-05-20', isDailyPlan: false }],
        },
      })),
    });

    const result = await runTurn(harness, '补记一下上周的周报');

    const warningBlock = result.assistantMessage.blocks.find((block) => block.kind === 'warning');
    expect(warningBlock).toBeDefined();
    if (warningBlock?.kind === 'warning') {
      expect(warningBlock.warnings[0]).toContain('日期在过去');
      expect(warningBlock.warnings[0]).toContain('2026-05-20');
    }
    expect(blockKinds(result)).toContain('candidate-set');
  });

  it('候选日期在当天或未来时不追加警告块', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          tasks: [{ title: '正常任务', planDate: AI_CHAT_FIXTURE_TOMORROW, isDailyPlan: true }],
        },
      })),
    });

    const result = await runTurn(harness, '明天记得写周报');

    expect(result.assistantMessage.blocks.some((block) => block.kind === 'warning')).toBe(false);
  });
});

describe('包3 G7：会话上次活跃日期透传', () => {
  const runTurnWithSessionDate = async (
    harness: ReturnType<typeof createHarness>,
    sessionLastActiveDate?: string,
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text: '记一下今天喝水 300ml',
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    ...(sessionLastActiveDate ? { sessionLastActiveDate } : {}),
  });

  it('提供时写入 parse 上下文；缺省时上下文不带该字段', async () => {
    const harnessWithDate = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });
    await runTurnWithSessionDate(harnessWithDate, '2026-05-22');
    const callArg = harnessWithDate.parseInput.mock.calls[0][0];
    expect(callArg.context.sessionLastActiveDate).toBe('2026-05-22');

    const harnessWithout = createHarness({
      parseInput: vi.fn(async () => createParseResult()),
    });
    await runTurnWithSessionDate(harnessWithout);
    const callArgWithout = harnessWithout.parseInput.mock.calls[0][0];
    expect(callArgWithout.context.sessionLastActiveDate).toBeUndefined();
  });
});

// 澄清链路体检修复（2026-11-11）：外搜确认闭环、星期矛盾去重收窄、风险澄清话术。
describe('澄清链路体检：外搜确认闭环与星期矛盾去重收窄', () => {
  const WEB_TOOL_STATE = {
    localRecords: true,
    webSearch: true,
    knowledgeBase: false,
    mcp: false,
  };

  const runTurnWithExtras = async (
    harness: ReturnType<typeof createHarness>,
    text: string,
    extra: Partial<Parameters<ReturnType<typeof createAIChatOrchestrator>['runAIChatTurn']>[0]> = {},
    toolState = WEB_TOOL_STATE,
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState,
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    ...extra,
  });

  it('外搜确认澄清携带发起轮次的原始输入（originTurnText）', async () => {
    const harness = createHarness();
    const text = '结合我最近的记录，查一下最新的睡眠建议。';

    const result = await runTurnWithExtras(harness, text);

    const consent = result.clarifications.find(
      (state) => state.id === WEB_SEARCH_CONSENT_CLARIFICATION_ID,
    );
    expect(consent).toBeDefined();
    expect(consent?.originTurnText).toBe(text);
    expect(harness.runAIWebSearch).not.toHaveBeenCalled();
  });

  it('已授权 query-only 时跳过确认澄清直接搜索，且不携带本地摘要', async () => {
    const harness = createHarness();

    const result = await runTurnWithExtras(
      harness,
      '结合我最近的记录，查一下最新的睡眠建议。',
      { webSearchConsent: 'query-only' },
    );

    expect(harness.runAIWebSearch).toHaveBeenCalledTimes(1);
    expect(harness.runAIWebSearch.mock.calls[0][0]).toMatchObject({ sendLocalContext: false });
    expect(result.clarifications).toHaveLength(0);
    expect(blockKinds(result)).toContain('tool-call');
  });

  it('已授权 allow-local-context 时搜索携带本地摘要', async () => {
    const harness = createHarness();

    await runTurnWithExtras(
      harness,
      '结合我最近的记录，查一下最新的睡眠建议。',
      { webSearchConsent: 'allow-local-context' },
    );

    expect(harness.runAIWebSearch).toHaveBeenCalledTimes(1);
    expect(harness.runAIWebSearch.mock.calls[0][0]).toMatchObject({ sendLocalContext: true });
  });

  it('含「周」字的无关澄清问题不再吞掉星期矛盾澄清', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createParseResult().parsed,
          clarificationQuestions: [
            {
              id: 'q-repeat',
              question: '这周要重复几次？',
              selectionMode: 'single',
              options: [],
            },
          ],
        },
      })),
    });

    // 夹具锚点 2026-05-24 为周日：声称「今天周一」构成矛盾。
    const result = await runTurnWithExtras(
      harness,
      '今天周一，我去了趟医院',
      {},
      { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    );

    // parse 澄清 + 注入的矛盾澄清同轮共存（旧口径 JSON 全量含「周」即吞掉后者）。
    expect(result.clarifications).toHaveLength(2);
    expect(result.clarifications.some(
      (state) => state.id === 'clarification-today-weekday-conflict',
    )).toBe(true);
  });

  it('parse 已就今天星期出澄清时矛盾澄清仍去重', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createParseResult(),
        parsed: {
          ...createParseResult().parsed,
          clarificationQuestions: [
            {
              id: 'q-weekday',
              question: '你说的是今天周一还是周日？',
              selectionMode: 'single',
              options: [],
            },
          ],
        },
      })),
    });

    const result = await runTurnWithExtras(
      harness,
      '今天周一，我去了趟医院',
      {},
      { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    );

    expect(result.clarifications).toHaveLength(1);
    expect(result.clarifications[0]?.question.id).toBe('q-weekday');
  });

  it('risk-confirm 澄清分支话术不再说「多个可能目标」', async () => {
    const riskyProposal: AIActionProposal = {
      id: 'proposal-risky',
      sessionId: 'session-1',
      messageId: 'message-1',
      toolName: 'task.delete',
      title: '删除旧任务',
      summary: '高风险：删除不可自动执行',
      arguments: {},
      riskLevel: 'high',
      executionMode: 'confirm',
      confidence: 0.9,
      targetRefs: [],
      createdAt: AI_CHAT_FIXTURE_NOW,
      status: 'pending',
    };
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [riskyProposal]),
    });

    const result = await runTurnWithExtras(
      harness,
      '把任务改一下',
      {},
      { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
    );

    expect(result.assistantMessage.blocks[0]).toMatchObject({
      kind: 'text',
      text: '其中有些操作风险较高，我不会直接执行，先确认一下你想怎么处理。',
    });
    expect(result.clarifications[0]?.kind).toBe('risk-confirm');
    expect(result.clarifications[0]?.relatedProposalIds).toEqual(['proposal-risky']);
  });
});

// 2026-11-17 历史材料读取轮（F3）：回看模型组织三路径。
describe('aiChatOrchestrator F3：recall 模型组织与模板保底', () => {
  const matched = [{
    id: 'journal-1',
    sourceType: 'journal',
    sourceId: 'journal-1',
    title: '2026-05-10 日记',
    summary: '去了长城',
    date: '2026-05-10',
    excerpt: '国庆假期第一天，和朋友去了长城。',
  }];

  it('命中证据时走回看作答通道：正文为模型文本、引用仍确定性生成', async () => {
    const recallAnswer = vi.fn(async () => ({
      ok: true,
      replyText: '上周你去了长城 [1]。',
      reasoning: '思考内容',
    }));
    const harness = createHarness({ recallAnswer, recallMatchedEvidence: matched });
    const result = await runTurn(harness, '上周我干了什么');

    expect(result.routeId).toBe('recall');
    expect(recallAnswer).toHaveBeenCalledTimes(1);
    const evidenceArg = recallAnswer.mock.calls[0][0].evidence;
    expect(evidenceArg[0]).toMatchObject({ label: '2026-05-10 日记', sourceType: 'journal' });
    // 测试锚点（2026-05-18 周一）下「上周」解析为自然周区间，区间标签随载荷传入。
    expect(recallAnswer.mock.calls[0][0].rangeLabel).toBe('上周（2026-05-11 至 2026-05-17）');
    expect(result.assistantMessage.blocks.some(
      (block) => block.kind === 'thinking',
    )).toBe(true);
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toBe('上周你去了长城 [1]。');
    expect(result.assistantMessage.blocks.some(
      (block) => block.kind === 'citations',
    )).toBe(true);
  });

  it('回看作答失败时退回模板回答（保底不空转）', async () => {
    const recallAnswer = vi.fn(async () => ({
      ok: false,
      replyText: '',
      error: { code: 'timeout', retryable: true, message: '超时' },
    }));
    const harness = createHarness({ recallAnswer, recallMatchedEvidence: matched });
    const result = await runTurn(harness, '上周我干了什么');

    expect(result.routeId).toBe('recall');
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toBe('上周拖延最多的是统计页导出。');
    expect(result.assistantMessage.blocks.some(
      (block) => block.kind === 'citations',
    )).toBe(true);
  });

  it('回看作答抛错时同样退回模板回答', async () => {
    const recallAnswer = vi.fn(async () => { throw new Error('network down'); });
    const harness = createHarness({ recallAnswer, recallMatchedEvidence: matched });
    const result = await runTurn(harness, '上周我干了什么');

    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toBe('上周拖延最多的是统计页导出。');
  });

  it('零命中时不调回看作答通道（诚实模板）', async () => {
    const recallAnswer = vi.fn(async () => ({ ok: true, replyText: '不该被调用' }));
    const harness = createHarness({ recallAnswer });
    const result = await runTurn(harness, '上周我干了什么');

    expect(recallAnswer).not.toHaveBeenCalled();
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    // 空命中走模板保底（mock 的固定答案文本）。
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toBe('上周拖延最多的是统计页导出。');
  });

  it('带区间锚点词时区间标签随载荷传入回看作答', async () => {
    const recallAnswer = vi.fn(async () => ({ ok: true, replyText: '文本' }));
    const harness = createHarness({ recallAnswer, recallMatchedEvidence: matched });
    await runTurn(harness, '上上周我干了啥');

    expect(recallAnswer.mock.calls[0][0].rangeLabel).toBe('上上周（2026-05-04 至 2026-05-10）');
  });
});

// 2026-11-17 2.1.41 修复 B：短追问继承直答（RM63 治本）。
describe('aiChatOrchestrator 2.1.41 B：followup-inherit 短追问继承', () => {
  const COURSE_ANSWER = '周一（2026-05-18）共 1 门课：\n1. 高等数学 08:00-09:35 · 张老师';

  const courseSnapshot = () => {
    const snapshot = createAIChatScenarioSnapshot();
    snapshot.courses = [
      {
        id: 'course-1',
        name: '高等数学',
        teacher: '张老师',
        color: '#3b82f6',
        schedule: [
          {
            id: 'schedule-1',
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '09:35',
            weekType: 'all' as const,
            startWeek: 1,
            endWeek: 16,
          },
        ],
        semesterId: '',
        createdAt: '2026-05-18T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    return snapshot;
  };

  it('课表直答后「明天呢」继承课程主题直答明天课表（RM63 治本）', async () => {
    const harness = createHarness({ snapshot: courseSnapshot() });
    const result = await runTurnWithHistory(harness, '明天呢', [
      { role: 'user', content: '今天有什么课' },
      { role: 'assistant', content: COURSE_ANSWER },
    ]);

    expect(result.routeId).toBe('followup-inherit');
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    // 锚点 2026-05-24 为周日，「明天」= 05-25 周一：直答应报周一的真实课表
    // （恰好周一有高数课），不得像基线那样编造出不存在的课。
    const answer = textBlock && textBlock.kind === 'text' ? textBlock.text : '';
    expect(answer).toContain('2026-05-25');
    expect(answer).toContain('高等数学');
    expect(answer).not.toContain('大学物理');
    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('花销直答后「那上周呢」继承花销主题走周口径直答', async () => {
    const harness = createHarness();
    const result = await runTurnWithHistory(harness, '那上周呢', [
      { role: 'user', content: '上个月花了多少钱' },
      { role: 'assistant', content: '本月（2026-05-01 至 2026-05-31）没有饮食花费记录。' },
    ]);

    expect(result.routeId).toBe('followup-inherit');
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toContain('2026-05-11');
  });

  it('睡眠直答后「明天呢」未来×当日型主题确定性诚实回答不进模型', async () => {
    const harness = createHarness();
    const result = await runTurnWithHistory(harness, '明天呢', [
      { role: 'user', content: '昨天睡得怎么样' },
      { role: 'assistant', content: '2026-05-23 睡眠：23:10 入睡，06:50 起床，共 7 小时 40 分钟' },
    ]);

    expect(result.routeId).toBe('followup-inherit');
    const textBlock = result.assistantMessage.blocks.find((block) => block.kind === 'text');
    expect(textBlock && textBlock.kind === 'text' ? textBlock.text : '').toBe('明天还没有睡眠记录。');
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('回看组织回答后「那上上周呢」继承区间回看走 recall 路由（RM61 补强）', async () => {
    const harness = createHarness({
      recallAnswer: vi.fn(async () => ({
        ok: true,
        replyText: '上周（2026-10-05 至 2026-10-11）你完成了英语听力打卡五次，数据库作业推进过半 [1]。',
      })),
      recallMatchedEvidence: [{
        id: 'journal-1',
        sourceType: 'journal',
        sourceId: 'journal-1',
        title: '2026-05-10 日记',
        summary: '记录',
        date: '2026-05-10',
        excerpt: '记录内容',
      }],
    });
    const result = await runTurnWithHistory(harness, '那上上周呢', [
      { role: 'user', content: '上周我做了什么' },
      { role: 'assistant', content: '上周（2026-10-05 至 2026-10-11）你完成了英语听力打卡五次，数据库作业推进过半 [1]。' },
    ]);

    expect(result.routeId).toBe('recall');
    expect(harness.freeformChat).not.toHaveBeenCalled();
  });

  it('守护：非短追问/无历史/主题不识别放行原流程', async () => {
    const harness = createHarness();
    const noHistory = await runTurnWithHistory(harness, '明天呢', []);
    expect(noHistory.routeId).not.toBe('followup-inherit');

    const unrecognized = await runTurnWithHistory(harness, '明天呢', [
      { role: 'user', content: '随便聊聊' },
      { role: 'assistant', content: '好呀，想聊点什么？' },
    ]);
    expect(unrecognized.routeId).not.toBe('followup-inherit');

    const notFollowup = await runTurn(harness, '明天我该专注多久合适？');
    expect(notFollowup.routeId).not.toBe('followup-inherit');
  });
});

// 2026-11-17 口语化探索轮（CV13）：泛指 targetHint 守卫。
describe('aiChatOrchestrator 口语化探索轮：泛指 targetHint 守卫（CV13）', () => {
  const createVagueUpdateResult = (
    taskUpdates: Array<{ targetHint: string; status?: string; planDate?: string }>,
  ) => ({
    ...createEmptyParseResult(),
    parsed: {
      ...createEmptyAIAssistantParsePayload(),
      taskUpdates: taskUpdates as never,
    },
  });

  it('纯泛指候选剥除并转澄清，不出候选卡不落兜底对话', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createVagueUpdateResult([
        { targetHint: '上次说的那个任务', status: 'completed' },
      ])),
      freeformChat: vi.fn(),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '上次说的那个任务弄完了');

    expect(harness.freeformChat).not.toHaveBeenCalled();
    expect(blockKinds(result)).not.toContain('candidate-set');
    expect(blockKinds(result)).toContain('clarification');
    expect(result.clarifications).toHaveLength(1);
    expect(result.clarifications[0]?.kind).toBe('field-missing');
    expect(result.clarifications[0]?.question.question).toContain('哪个任务');
  });

  it('混合候选：泛指剥除、具体目标保留并在候选卡附澄清', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createVagueUpdateResult([
        { targetHint: '那个', status: 'completed' },
        { targetHint: '高数作业', status: 'completed' },
      ])),
      freeformChat: vi.fn(),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '把那个弄完了，高数作业也弄完了');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    expect(candidateBlock).toBeTruthy();
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.taskUpdates.map((candidate) => candidate.targetHint)).toEqual(['高数作业']);
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'clarification')).toBe(true);
  });

  it('含内容词的 targetHint 不误伤（「数据库的东西」保留为候选）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createVagueUpdateResult([
        { targetHint: '数据库的东西', planDate: '2026-10-16' },
      ])),
      freeformChat: vi.fn(),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '把那个数据库的东西推迟一天');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    expect(candidateBlock).toBeTruthy();
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'clarification')).toBe(false);
  });
});

// 2026-11-18 观察项跟进（CV26）：新建任务与既有任务同日疑似重复的可见警告。
describe('aiChatOrchestrator 观察项跟进：同日疑似重复任务警告（CV26）', () => {
  const baseSnapshot = createAIChatScenarioSnapshot();
  const snapshotWithBanHui = () => ({
    ...baseSnapshot,
    tasks: [
      {
        id: 'task-banhui',
        title: '班会',
        status: 'todo' as const,
        planDate: '2026-05-24',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-24T08:00:00.000Z',
        updatedAt: '2026-05-24T08:00:00.000Z',
      },
    ],
  });
  const createNewTaskResult = (planDate: string) => ({
    ...createEmptyParseResult(),
    parsed: {
      ...createEmptyAIAssistantParsePayload(),
      tasks: [
        { title: '开班会', planDate, startTime: '15:00', isDailyPlan: false },
      ] as never,
    },
  });

  it('CV26：同日互含（开班会⊃班会）时出疑似重复警告', async () => {
    const harness = createHarness({
      snapshot: snapshotWithBanHui(),
      parseInput: vi.fn(async () => createNewTaskResult('2026-05-24')),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '诶对了，今天下午三点要开班会');

    const warningBlock = result.assistantMessage.blocks.find((block) => block.kind === 'warning');
    expect(warningBlock).toBeTruthy();
    expect(JSON.stringify(warningBlock)).toContain('可能是同一事项');
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(true);
  });

  it('日期不同不误伤（无警告）', async () => {
    const harness = createHarness({
      snapshot: snapshotWithBanHui(),
      parseInput: vi.fn(async () => createNewTaskResult('2026-05-26')),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '后天下午三点要开班会');

    expect(result.assistantMessage.blocks.some((block) => block.kind === 'warning')).toBe(false);
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'candidate-set')).toBe(true);
  });
});

// 2026-11-18 观察项跟进（CV27/CV38）：已产结构化候选时草稿逐行去重复（硬防线，
// 提示词条目被模型绕过时的确定性兜底）。
describe('aiChatOrchestrator 观察项跟进：草稿与结构化候选去重复（CV27/CV38）', () => {
  const createDietDraftResult = (draftText: string, dietNames: string[]) => ({
    ...createEmptyParseResult(),
    parsed: {
      ...createEmptyAIAssistantParsePayload(),
      dietCandidates: dietNames.map((name) => ({
        date: null, time: null, mealType: 'lunch', name, tags: [], quantityText: null, cost: null,
      })) as never,
      dailySummaryDraft: { appendText: draftText },
    },
  });

  it('CV27：草稿行含饮食候选名时剔除该行，空稿不再出候选卡', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createDietDraftResult(
        '## 今日记录\n- 中午吃了食堂，觉得挺好吃的。',
        ['食堂'],
      )),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '那个啥，今天中午吃了食堂，还挺好吃的');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    expect(candidateBlock).toBeTruthy();
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dailySummaryDraft?.appendText?.trim() ?? '').toBe('');
  });

  it('草稿行不含候选名时保留（感受不丢失）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => createDietDraftResult(
        '## 今日记录\n- 觉得今天节奏还行，没那么焦虑。',
        ['食堂'],
      )),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '今天中午吃了食堂，觉得节奏还行');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dailySummaryDraft?.appendText).toContain('没那么焦虑');
  });

  it('无结构化候选时草稿原样保留', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [],
          dailySummaryDraft: { appendText: '## 今日记录\n- 中午吃了食堂。' },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });

    const result = await runTurn(harness, '记一下今天中午吃了食堂');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dailySummaryDraft?.appendText).toContain('中午吃了食堂');
  });
});

// ── 大段混杂并行 capture 与 capture 层守卫（2026-11-18 探索轮修复，计划
// docs/plans/2026-11-18-ai-assistant-colloquial-vague-block-explore-fix-plan.md）────
describe('aiChatOrchestrator 大段混杂并行 capture 与守卫', () => {
  const MIXED_ADVICE_TEXT = '早上八点吃了包子喝了豆浆，上午一直在摸鱼啥也没干成，你说我这拖延症咋整啊，下午还得写实验报告';
  const MIXED_EMOTION_TEXT = '今天真的心态崩了学不进去，中午就随便吃了碗面花了十二块，下午瘫着刷了俩小时手机';

  it('建议通道长混杂段：回复保留且并行 capture 附加候选卡', async () => {
    const harness = createHarness();
    const result = await runTurn(harness, MIXED_ADVICE_TEXT);

    expect(result.routeId).toBe('advice');
    const kinds = blockKinds(result);
    expect(kinds).toContain('candidate-set');
    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates.length).toBeGreaterThan(0);
    // 建议正文与摘要仍在（并行 capture 不顶掉主通道回复）。
    expect(kinds).toContain('analysis-summary');
  });

  it('情绪通道长混杂段：共情回复保留且并行 capture 附加候选卡', async () => {
    const harness = createHarness();
    const result = await runTurn(harness, MIXED_EMOTION_TEXT);

    expect(result.routeId).toBe('emotional-support');
    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates.length).toBeGreaterThan(0);
    // 共情正文仍在。
    expect(result.assistantMessage.blocks.some((block) => block.kind === 'text' && block.text.length > 0)).toBe(true);
  });

  it('短建议问句不触发并行 capture（零附加）', async () => {
    const harness = createHarness();
    const result = await runTurn(harness, '最近总是熬夜，咋整？');

    expect(result.routeId).toBe('advice');
    expect(blockKinds(result)).not.toContain('candidate-set');
  });

  it('长纯倾诉无记录信号不触发并行 capture', async () => {
    const harness = createHarness();
    const result = await runTurn(harness, '今天真的心态崩了学不进去，感觉自己像个废物，什么都做不好，真的特别的烦');

    expect(result.routeId).toBe('emotional-support');
    expect(blockKinds(result)).not.toContain('candidate-set');
    expect(harness.parseInput).not.toHaveBeenCalled();
  });

  it('泛指新建任务候选被剥除并转澄清，内容词任务保留', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          tasks: [
            { title: '把上次说的那个东西弄完', planDate: AI_CHAT_FIXTURE_ACTIVE_DATE, dateMode: 'single' as const },
            { title: '弄答辩的东西', planDate: AI_CHAT_FIXTURE_ACTIVE_DATE, dateMode: 'single' as const },
          ],
          waterCandidate: { date: AI_CHAT_FIXTURE_ACTIVE_DATE, amount: 400 },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '下午把上次说的那个东西弄完，然后喝了一杯水');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.tasks.map((task) => task.title)).toEqual(['弄答辩的东西']);
    expect(candidateBlock.payload.waterCandidate?.amount).toBe(400);
    // 泛指项转澄清。
    const clarifyText = result.assistantMessage.blocks
      .filter((block) => block.kind === 'clarification')
      .flatMap((block) => (block.kind === 'clarification' ? block.questions : []))
      .map((question) => question.question)
      .join(' ');
    expect(clarifyText).toContain('新建');
  });

  it('序数指代 + 候选池多任务：更新候选剥除并澄清列池标题', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          taskUpdates: [
            { targetHint: '看电影', planDate: AI_CHAT_FIXTURE_ACTIVE_DATE },
          ],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const now = new Date().toISOString();
    const result = await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '把前一个挪到今天吧',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
      recentCandidates: [
        {
          kind: 'tasks',
          index: 0,
          payload: { title: '交高数作业', planDate: AI_CHAT_FIXTURE_TOMORROW },
          summary: '新建任务「交高数作业」，planDate=2026-05-25',
          createdAt: now,
        },
        {
          kind: 'tasks',
          index: 1,
          payload: { title: '数据库作业', planDate: AI_CHAT_FIXTURE_TOMORROW },
          summary: '新建任务「数据库作业」，planDate=2026-05-25',
          createdAt: now,
        },
      ],
    });

    // 更新候选剥除后段内无其余候选 → 按既有出口走纯澄清分支（不出候选卡）。
    expect(blockKinds(result)).not.toContain('candidate-set');
    const options = result.assistantMessage.blocks
      .filter((block) => block.kind === 'clarification')
      .flatMap((block) => (block.kind === 'clarification' ? block.questions : []))
      .flatMap((question) => question.options)
      .map((option) => option.label);
    expect(options).toContain('交高数作业');
    expect(options).toContain('数据库作业');
  });

  it('序数指代 + 候选池唯一任务：更新候选保留', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          taskUpdates: [
            { targetHint: '交高数作业', planDate: AI_CHAT_FIXTURE_ACTIVE_DATE },
          ],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const now = new Date().toISOString();
    const result = await harness.orchestrator.runAIChatTurn({
      sessionId: 'session-1',
      text: '把前一个挪到今天吧',
      entry: ENTRY,
      snapshot: harness.snapshot,
      provider: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
        enableStreaming: false,
      },
      runtimeSettings: RUNTIME_SETTINGS,
      toolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      nowIso: AI_CHAT_FIXTURE_NOW,
      recentCandidates: [
        {
          kind: 'tasks',
          index: 0,
          payload: { title: '交高数作业', planDate: AI_CHAT_FIXTURE_TOMORROW },
          summary: '新建任务「交高数作业」，planDate=2026-05-25',
          createdAt: now,
        },
      ],
    });

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.taskUpdates).toHaveLength(1);
  });

  it('文本唯一日期锚词兜底空日期候选（昨晚）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          sleepCandidate: { bedtime: '23:30', wakeTime: '07:00', note: '十二点前就睡了' },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '记一下昨晚睡得还行，十二点前就睡了，早上七点自然醒的');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.sleepCandidate?.date).toBe('2026-05-23');
  });

  it('同分句类型化锚词兜底：「昨晚吃了火锅」饮食补昨天（v3 分句类型语义）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: '', mealType: 'dinner', name: '火锅' }],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '明早要跑步来着，昨晚还吃了火锅');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates[0]?.date).toBe('2026-05-23');
  });

  it('问句分句里的日期锚词不参与兜底（CB05 回归：明儿查询不污染今日饮食）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: '', mealType: 'dinner', name: '黄焖鸡' }],
          focusCandidates: [{ date: '', minutes: 120 }],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '下午在图书馆专注了俩小时把高数作业干完了，晚饭吃的黄焖鸡十八块，对了明儿有啥安排啊？');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates[0]?.date).toBe('');
    expect(candidateBlock.payload.focusCandidates[0]?.date).toBe('');
  });

  it('未来日期锚词不兜底当日型候选（CB06 回归：明天汇报不污染今晚烧烤）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: '', mealType: 'dinner', name: '烧烤' }],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '晚上吃了烧烤花了四十来块，然后出去跑了三公里，明天下午还得跟导师汇报来着');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates[0]?.date).toBe('');
  });

  it('闲耗叙述不保留专注候选（CB02 守卫：刷手机≠专注）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: AI_CHAT_FIXTURE_ACTIVE_DATE, mealType: 'lunch', name: '面' }],
          focusCandidates: [{ date: AI_CHAT_FIXTURE_ACTIVE_DATE, minutes: 120 }],
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, MIXED_EMOTION_TEXT);

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.focusCandidates).toHaveLength(0);
    expect(candidateBlock.payload.dietCandidates).toHaveLength(1);
  });

  it('日期锚兜底分句类型化：昨晚锚只补睡眠候选不污染当日饮食（CB07 回归）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: '', mealType: 'lunch', name: '炒饭' }],
          sleepCandidate: { bedtime: '23:30', wakeTime: '07:00', note: '昨晚没睡好' },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '焦虑得昨晚都没睡好，你说我咋办啊，中午也就扒拉了口炒饭');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.dietCandidates[0]?.date).toBe('');
    expect(candidateBlock.payload.sleepCandidate?.date).toBe('2026-05-23');
  });

  it('草稿剥离扩展：习惯打卡行被剥、感受行保留', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          habitRecordCandidates: [
            { habitTargetHint: '背单词', date: AI_CHAT_FIXTURE_ACTIVE_DATE, value: 50 },
          ],
          dailySummaryDraft: { appendText: '## 今日生活\n- 背了五十个单词\n- 今天心情不错' },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '背了五十个单词，感觉还不错');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    const draft = candidateBlock.payload.dailySummaryDraft?.appendText ?? '';
    expect(draft).not.toContain('背了五十个单词');
    expect(draft).toContain('今天心情不错');
  });

  it('草稿剥离扩展：餐次改述行被剥（候选名不在行内也剥）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          dietCandidates: [{ date: AI_CHAT_FIXTURE_ACTIVE_DATE, mealType: 'lunch', name: '面条' }],
          dailySummaryDraft: { appendText: '## 今日记录\n- 中午吃了碗面\n- 有点累' },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '中午吃了碗面，有点累');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    const draft = candidateBlock.payload.dailySummaryDraft?.appendText ?? '';
    expect(draft).not.toContain('中午吃了碗面');
    expect(draft).toContain('有点累');
  });

  it('草稿剥离扩展：专注行与完成态任务行被剥', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => ({
        ...createEmptyParseResult(),
        parsed: {
          ...createEmptyAIAssistantParsePayload(),
          focusCandidates: [{ date: AI_CHAT_FIXTURE_ACTIVE_DATE, minutes: 120 }],
          taskUpdates: [{ targetHint: '高数作业', status: 'completed' }],
          dailySummaryDraft: {
            appendText: '## 今日记录\n- 下午在图书馆专注了俩小时，完成了高数作业\n- 累',
          },
        },
      })),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '下午专注了俩小时把高数作业干完了，累');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    const draft = candidateBlock.payload.dailySummaryDraft?.appendText ?? '';
    expect(draft).not.toContain('图书馆专注');
    expect(draft).toContain('累');
  });
});

// ── 修改已有内容指令不清守卫（2026-11-18 修改指令探索轮修复 FM-M3/FM-M6）────
describe('aiChatOrchestrator 修改指令探索轮守卫：空泛 status 猜测与序数空池澄清', () => {
  const buildUpdateResult = (
    taskUpdates: Array<Record<string, unknown>>,
    clarificationQuestions: Array<Record<string, unknown>> = [],
  ) => ({
    ...createEmptyParseResult(),
    parsed: {
      ...createEmptyAIAssistantParsePayload(),
      taskUpdates,
      clarificationQuestions,
    },
  });
  const collectClarifyQuestions = (result: Awaited<ReturnType<typeof runTurn>>) => result
    .assistantMessage.blocks
    .filter((block) => block.kind === 'clarification')
    .flatMap((block) => (block.kind === 'clarification' ? block.questions : []));

  it('FM-M3（MU09）：空泛「更新一下」产出的 status=completed 候选被剥除并转澄清', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => buildUpdateResult([
        { targetHint: '高数作业', status: 'completed' },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '高数作业那条更新一下');

    // 剥除后无其余候选 → 纯澄清分支（不出候选卡）。
    expect(blockKinds(result)).not.toContain('candidate-set');
    const questions = collectClarifyQuestions(result);
    expect(questions.some((question) => question.question.includes('更新'))).toBe(true);
  });

  it('FM-M3：状态线索词面命中时 status 保留（「其实昨天就交了」）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => buildUpdateResult([
        { targetHint: '高数作业', status: 'completed' },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '高数作业其实昨天就交了');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.taskUpdates).toHaveLength(1);
    expect(candidateBlock.payload.taskUpdates[0]?.status).toBe('completed');
  });

  it('FM-M3：无 status 的更新候选零影响（「更新一下高数作业」）', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => buildUpdateResult([
        { targetHint: '高数作业', planDate: AI_CHAT_FIXTURE_TOMORROW },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '更新一下高数作业');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.taskUpdates).toHaveLength(1);
    expect(candidateBlock.payload.taskUpdates[0]?.planDate).toBe(AI_CHAT_FIXTURE_TOMORROW);
  });

  it('FM-M6（MU16）：序数 + 空池 + 模型循环选项澄清 → 替换为快照真实任务选项', async () => {
    const base = createAIChatScenarioSnapshot();
    const harness = createHarness({
      snapshot: {
        ...base,
        tasks: [
          { id: 't-a', title: '晨间阅读', status: 'completed' as const, planDate: '2026-05-20', dateMode: 'single' as const, startDate: '2026-05-20', isDailyPlan: false, timeSpent: 0, createdAt: AI_CHAT_FIXTURE_NOW, updatedAt: AI_CHAT_FIXTURE_NOW, deletedAt: null },
          { id: 't-b', title: '写日报', status: 'todo' as const, planDate: '2026-05-24', dateMode: 'single' as const, startDate: '2026-05-24', isDailyPlan: false, timeSpent: 0, createdAt: AI_CHAT_FIXTURE_NOW, updatedAt: AI_CHAT_FIXTURE_NOW, deletedAt: null },
          { id: 't-c', title: '高数作业', status: 'todo' as const, planDate: '2026-05-26', dateMode: 'single' as const, startDate: '2026-05-26', isDailyPlan: false, timeSpent: 0, createdAt: AI_CHAT_FIXTURE_NOW, updatedAt: AI_CHAT_FIXTURE_NOW, deletedAt: null },
          { id: 't-d', title: '买礼物', status: 'todo' as const, planDate: '2026-05-25', dateMode: 'single' as const, startDate: '2026-05-25', isDailyPlan: false, timeSpent: 0, createdAt: AI_CHAT_FIXTURE_NOW, updatedAt: AI_CHAT_FIXTURE_NOW, deletedAt: null },
        ],
      },
      parseInput: vi.fn(async () => buildUpdateResult([], [
        {
          id: 'q-shell',
          question: '请问您指的是哪个任务？',
          selectionMode: 'single',
          options: [
            { id: 'o1', label: '第一个任务' },
            { id: 'o2', label: '第二个任务' },
            { id: 'o3', label: '第三个任务' },
          ],
        },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '把第二个任务提前一天');

    const questions = collectClarifyQuestions(result);
    // 循环选项问句被丢弃，注入快照真实选项（已完成任务不入列、按日期升序）。
    expect(questions).toHaveLength(1);
    const labels = questions[0]?.options.map((option) => option.label) ?? [];
    expect(labels).toEqual(['写日报（2026-05-24）', '买礼物（2026-05-25）', '高数作业（2026-05-26）']);
    expect(questions[0]?.question).toContain('哪个任务');
  });

  it('FM-M6：纯序数查询（无修改动词）不注入，模型问句保留', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => buildUpdateResult([], [
        {
          id: 'q-shell',
          question: '你指的是哪个任务？',
          selectionMode: 'single',
          options: [
            { id: 'o1', label: '第一个任务' },
            { id: 'o2', label: '第二个任务' },
          ],
        },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '第二个任务是什么来着');

    const questions = collectClarifyQuestions(result);
    expect(questions).toHaveLength(1);
    expect(questions[0]?.options.map((option) => option.label)).toEqual(['第一个任务', '第二个任务']);
  });

  it('FM-M6：具名更新候选不被空池序数守卫剥除', async () => {
    const harness = createHarness({
      parseInput: vi.fn(async () => buildUpdateResult([
        { targetHint: '高数作业', description: '补充说明' },
      ])),
      buildActionProposals: vi.fn(() => []),
    });
    const result = await runTurn(harness, '把第一个改一下，高数作业补个备注');

    const candidateBlock = result.assistantMessage.blocks.find((block) => block.kind === 'candidate-set');
    if (candidateBlock?.kind !== 'candidate-set') throw new Error('missing candidate block');
    expect(candidateBlock.payload.taskUpdates.map((task) => task.targetHint)).toEqual(['高数作业']);
  });
});

describe('aiChatOrchestrator M1 中断与取消门禁', () => {
  const createAutoProposal = (id: string): AIActionProposal => ({
    id,
    sessionId: 'session-1',
    messageId: 'message-pending',
    toolName: 'task.create',
    title: `自动任务-${id}`,
    summary: '低风险自动执行',
    arguments: {},
    riskLevel: 'low',
    executionMode: 'auto',
    confidence: 0.9,
    targetRefs: [],
    createdAt: AI_CHAT_FIXTURE_NOW,
    status: 'pending',
  });

  const runControlledTurn = (
    harness: ReturnType<typeof createHarness>,
    text: string,
    options: {
      runId?: string;
      isCancelled?: () => boolean;
      toolState?: {
        localRecords: boolean;
        webSearch: boolean;
        knowledgeBase: boolean;
        mcp: boolean;
      };
    } = {},
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: options.toolState ?? {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    ...(options.runId ? { runId: options.runId } : {}),
    ...(options.isCancelled ? { isCancelled: options.isCancelled } : {}),
  });

  it('在 parseInput 返回瞬间被取消时短路后续动作，绝不触发自动写库', async () => {
    let cancelled = false;
    const parseResult = createParseResult();
    const harness = createHarness({
      buildActionProposals: vi.fn(() => []),
      parseInput: vi.fn(async () => {
        cancelled = true;
        return {
          ...parseResult,
          parsed: {
            ...createEmptyAIAssistantParsePayload(),
            taskUpdates: [{ targetHint: '统计页导出', planDate: '2026-05-25' }],
          },
        };
      }),
    });

    const result = await runControlledTurn(harness, '把统计页导出改到明天', {
      runId: 'ai-run:cancel-after-parse',
      isCancelled: () => cancelled,
    });

    expect(harness.parseInput).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
    expect(harness.executeAIActionProposal).not.toHaveBeenCalled();
    expect(result.proposals).toEqual([]);
    expect(result.executions).toEqual([]);
  });

  it('自动执行多条提案中途被取消时停止剩余提案执行', async () => {
    let cancelled = false;
    const executeAIActionProposal = vi.fn(async ({ proposal }: { proposal: AIActionProposal }) => {
      cancelled = true;
      return {
        proposal: { ...proposal, status: 'executed' as const },
        execution: createExecution(proposal),
      };
    });
    const harness = createHarness({
      buildActionProposals: vi.fn(() => [createAutoProposal('p-1'), createAutoProposal('p-2')]),
      executeAIActionProposal,
    });

    const result = await runControlledTurn(harness, '新建两个测试任务', {
      runId: 'ai-run:cancel-mid-auto',
      isCancelled: () => cancelled,
    });

    expect(executeAIActionProposal).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
  });

  it('情绪倾诉通道收到 cancelled 时绝不回退到结构化 parseInput', async () => {
    const freeformChat = vi.fn(async () => ({
      ...createFreeformChatResult(),
      ok: false as const,
      replyText: '',
      message: '已手动停止生成。',
      error: {
        code: 'cancelled' as const,
        retryable: false,
        message: '已手动停止生成。',
      },
    }));
    const harness = createHarness({ freeformChat });

    const result = await runControlledTurn(
      harness,
      '老师，我这次期中考砸了，感觉整个人都不好了，能跟我说说话吗',
      { runId: 'ai-run:cancel-emotion' },
    );

    expect(harness.freeformChat).toHaveBeenCalledTimes(1);
    expect(harness.parseInput).not.toHaveBeenCalled();
    expect(result.cancelled).toBe(true);
  });

  it('周反思通道在生成反思信期间被取消时绝不产出或写入 reflectionLetter', async () => {
    let cancelled = false;
    const runReflection = vi.fn(async () => {
      cancelled = true;
      return createReflectionSuccess();
    });
    const harness = createHarness({ runReflection });

    const result = await runControlledTurn(harness, '生成本周反思信', {
      runId: 'ai-run:cancel-reflection',
      isCancelled: () => cancelled,
    });

    expect(runReflection).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
    expect(blockKinds(result)).not.toContain('reflection-letter');
  });

  it('回看通道与联网搜索通道透传 runId 并在取消时返回 cancelled 状态', async () => {
    let recallCancelled = false;
    const recallAnswer = vi.fn(async () => {
      recallCancelled = true;
      return {
        ok: false,
        replyText: '',
        error: { code: 'cancelled', retryable: false, message: '已手动停止生成。' },
      };
    });
    const recallHarness = createHarness({
      recallAnswer,
      recallMatchedEvidence: [{
        evidenceId: 'ev-1',
        sourceType: 'journal',
        sourceId: '2026-05-10',
        date: '2026-05-10',
        label: '2026-05-10 日记',
        excerpt: '去了长城',
        score: 0.9,
      }],
    });
    const recallResult = await runControlledTurn(recallHarness, '上周我干了什么', {
      runId: 'ai-run:cancel-recall',
      isCancelled: () => recallCancelled,
    });
    expect(recallAnswer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ runId: 'ai-run:cancel-recall' }),
    );
    expect(recallResult.cancelled).toBe(true);

    const runAIWebSearch = vi.fn(async () => ({
      status: 'cancelled' as const,
      citations: [],
      answer: '',
    }));
    const searchHarness = createHarness({ runAIWebSearch });
    const searchResult = await runControlledTurn(searchHarness, '搜索一下番茄工作法的最新实践', {
      runId: 'ai-run:cancel-web',
      toolState: {
        localRecords: false,
        webSearch: true,
        knowledgeBase: false,
        mcp: false,
      },
    });
    expect(runAIWebSearch).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'ai-run:cancel-web' }),
    );
    expect(searchResult.cancelled).toBe(true);
  });

  it('未传 runId 与 isCancelled 时完全保持 run-eval 默认兼容行为', async () => {
    const harness = createHarness();
    const result = await runControlledTurn(harness, '25号之前把房租交了');

    expect(result.cancelled).toBeFalsy();
    expect(harness.parseInput).toHaveBeenCalledWith(
      expect.objectContaining({ input: '25号之前把房租交了' }),
      undefined,
    );
  });
});

describe('aiChatOrchestrator 第4批 M5：多轮意图续接与 coach history 注入', () => {
  const runTurnWithContext = (
    harness: ReturnType<typeof createHarness>,
    text: string,
    extra: Partial<Parameters<ReturnType<typeof createAIChatOrchestrator>['runAIChatTurn']>[0]> = {},
  ) => harness.orchestrator.runAIChatTurn({
    sessionId: 'session-1',
    text,
    entry: ENTRY,
    snapshot: harness.snapshot,
    provider: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-test',
      enableStreaming: false,
    },
    runtimeSettings: RUNTIME_SETTINGS,
    toolState: {
      localRecords: true,
      webSearch: false,
      knowledgeBase: false,
      mcp: false,
    },
    activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    weekRange: WEEK_RANGE,
    nowIso: AI_CHAT_FIXTURE_NOW,
    ...extra,
  });

  it('缺省 turnContext 时保持原有默认路由（短追问落 capture）', async () => {
    const harness = createHarness();
    const result = await runTurnWithContext(harness, '展开说说');

    expect(result.routeId).toBe('capture');
    expect(harness.coach).not.toHaveBeenCalled();
    expect(harness.parseInput).toHaveBeenCalledTimes(1);
  });

  it('turnContext.lastIntent 为 advice/writing/emotional-support 时在 capture 前保守续接', async () => {
    const adviceHarness = createHarness();
    const adviceResult = await runTurnWithContext(adviceHarness, '展开说说', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
    });
    expect(adviceResult.routeId).toBe('advice');
    expect(adviceHarness.coach).toHaveBeenCalledTimes(1);
    expect(adviceHarness.parseInput).not.toHaveBeenCalled();

    const writingHarness = createHarness();
    const writingResult = await runTurnWithContext(writingHarness, '再短一点，30 字以内', {
      turnContext: { lastIntent: 'writing', contextClearedAt: null },
    });
    expect(writingResult.routeId).toBe('writing');
    expect(writingHarness.freeformChat).toHaveBeenCalledTimes(1);
    expect(writingHarness.freeformChat.mock.calls[0]?.[0]?.context?.contextSummary)
      .toContain('写作类文本');
    expect(writingHarness.parseInput).not.toHaveBeenCalled();

    const emotionHarness = createHarness();
    const emotionResult = await runTurnWithContext(emotionHarness, '还有点烦', {
      turnContext: { lastIntent: 'emotional-support', contextClearedAt: null },
    });
    expect(emotionResult.routeId).toBe('emotional-support');
    expect(emotionHarness.freeformChat).toHaveBeenCalledTimes(1);
    expect(emotionHarness.parseInput).not.toHaveBeenCalled();
  });

  it('硬守卫：即使带有 lastIntent，出现显式路由或记录/饮食/睡眠/习惯/饮水/反思/动作词一律不劫持', async () => {
    const recordHarness = createHarness();
    const dietResult = await runTurnWithContext(recordHarness, '今天中午吃了鸡胸肉沙拉', {
      turnContext: { lastIntent: 'writing', contextClearedAt: null },
    });
    expect(dietResult.routeId).toBe('capture');
    expect(recordHarness.parseInput).toHaveBeenCalledTimes(1);

    const waterHarness = createHarness();
    const waterResult = await runTurnWithContext(waterHarness, '今天喝了500ml水', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
    });
    expect(waterResult.routeId).toBe('capture');
    expect(waterHarness.coach).not.toHaveBeenCalled();
    expect(waterHarness.parseInput).toHaveBeenCalledTimes(1);

    const sleepHarness = createHarness();
    const sleepResult = await runTurnWithContext(sleepHarness, '昨晚睡了7小时', {
      turnContext: { lastIntent: 'emotional-support', contextClearedAt: null },
    });
    expect(sleepResult.routeId).toBe('capture');
    expect(sleepHarness.parseInput).toHaveBeenCalledTimes(1);

    const habitHarness = createHarness();
    const habitResult = await runTurnWithContext(habitHarness, '背单词打卡', {
      turnContext: { lastIntent: 'emotional-support', contextClearedAt: null },
    });
    expect(habitResult.routeId).toBe('capture');
    expect(habitHarness.parseInput).toHaveBeenCalledTimes(1);

    const reflectionHarness = createHarness();
    const reflectionResult = await runTurnWithContext(reflectionHarness, '生成本周反思信', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
    });
    expect(reflectionResult.routeId).toBe('weekly-reflection');
    expect(reflectionHarness.runReflection).toHaveBeenCalledTimes(1);
    expect(reflectionHarness.coach).not.toHaveBeenCalled();

    const queryHarness = createHarness({
      snapshot: {
        ...createAIChatScenarioSnapshot(),
        courses: [
          {
            id: 'course-1',
            name: '高等数学',
            teacher: '张老师',
            color: '#5B9745',
            defaultLocation: 'A-101',
            schedule: [
              {
                id: 'sched-1',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '09:35',
                location: 'A-101',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            semesterId: 'sem-1',
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
          },
        ],
        semesters: [
          {
            id: 'sem-1',
            name: '2026 春',
            startDate: '2026-03-02',
            totalWeeks: 16,
            isCurrent: true,
            createdAt: AI_CHAT_FIXTURE_NOW,
            updatedAt: AI_CHAT_FIXTURE_NOW,
          },
        ],
      },
    });
    const queryResult = await runTurnWithContext(queryHarness, '明天有什么课', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
    });
    expect(queryResult.routeId).toBe('local-query');
    expect(queryHarness.coach).not.toHaveBeenCalled();
  });

  it('handleFollowupInherit 仍严格优先于 shouldContinuePreviousIntent', async () => {
    const harness = createHarness();
    const result = await runTurnWithContext(harness, '明天呢', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
      chatHistory: [
        { role: 'user', content: '今天有什么课' },
        { role: 'assistant', content: '周一（2026-05-18）共 1 门课：\n1. 高等数学 08:00-09:35' },
      ],
    });

    expect(result.routeId).toBe('followup-inherit');
    expect(harness.coach).not.toHaveBeenCalled();
  });

  it('handleAdvice 收集最近最多 6 条非 contextExcluded 历史传给 coach；无有效历史时省略 history 字段', async () => {
    const withHistoryHarness = createHarness();
    const history = [
      { role: 'user' as const, content: '已排除旧消息', contextExcluded: true },
      ...Array.from({ length: 8 }, (_, index) => ({
        role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `有效历史-${index}`,
      })),
      { role: 'assistant' as const, content: '   ' },
    ];
    await runTurnWithContext(withHistoryHarness, '展开说说', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
      chatHistory: history as never,
    });

    expect(withHistoryHarness.coach).toHaveBeenCalledTimes(1);
    const coachPayload = withHistoryHarness.coach.mock.calls[0]?.[0];
    expect(coachPayload.history).toEqual([
      { role: 'user', content: '有效历史-2' },
      { role: 'assistant', content: '有效历史-3' },
      { role: 'user', content: '有效历史-4' },
      { role: 'assistant', content: '有效历史-5' },
      { role: 'user', content: '有效历史-6' },
      { role: 'assistant', content: '有效历史-7' },
    ]);

    const withoutHistoryHarness = createHarness();
    await runTurnWithContext(withoutHistoryHarness, '那每天时间怎么排？', {
      turnContext: { lastIntent: 'advice', contextClearedAt: null },
    });
    expect(withoutHistoryHarness.coach).toHaveBeenCalledTimes(1);
    expect('history' in withoutHistoryHarness.coach.mock.calls[0]![0]).toBe(false);
  });
});
