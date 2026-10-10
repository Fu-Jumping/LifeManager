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
import { createAIChatOrchestrator } from './aiChatOrchestrator';
import type {
  AIAssistantCoachResponse,
  AIAssistantEntryContext,
  AIAssistantParseResult,
  AIActionExecution,
  AIActionProposal,
  AIModelRuntimeSettings,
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

const createHarness = (overrides: {
  snapshot?: DBData;
  buildActionProposals?: ReturnType<typeof vi.fn>;
  parseInput?: ReturnType<typeof vi.fn>;
  coach?: ReturnType<typeof vi.fn>;
  executeAIActionProposal?: ReturnType<typeof vi.fn>;
  runAIWebSearch?: ReturnType<typeof vi.fn>;
} = {}) => {
  const snapshot = overrides.snapshot ?? createAIChatScenarioSnapshot();
  const parseInput = overrides.parseInput ?? vi.fn(async () => createParseResult());
  const coach = overrides.coach ?? vi.fn(async () => createCoachResult());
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
    matchedEvidence: [],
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
  const orchestrator = createAIChatOrchestrator({
    parseInput,
    coach,
    buildContextPack,
    searchContextPack,
    buildActionProposals: overrides.buildActionProposals,
    executeAIActionProposal,
    runAIWebSearch,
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
    buildContextPack,
    searchContextPack,
    executeAIActionProposal,
    runAIWebSearch,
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

const blockKinds = (result: Awaited<ReturnType<typeof runTurn>>) =>
  result.assistantMessage.blocks.map((block) => block.kind);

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
});
