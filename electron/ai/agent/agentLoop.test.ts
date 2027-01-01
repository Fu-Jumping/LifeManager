// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { ensureSchema } from '../../storage/schema';
import { createAgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import type {
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentRunInput,
} from '../../../src/types/aiAgent';
import type {
  AgentMessage,
  AgentStepRequest,
  AgentStepSuccess,
} from '../agentToolTypes';
import {
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from '../providerRegistry';
import { createOpenAICompatibleProvider } from '../providers/openaiCompatible';
import type { AIStreamDeltaKind } from '../streamBridge';
import type {
  AgentRegisteredTool,
  AgentToolBus,
  AgentToolContext,
  AgentToolExecutionOutcome,
} from '../tools/toolContract';
import {
  DEFAULT_AGENT_SYSTEM_PROMPT,
  detectUnverifiedReadClaim,
  detectUnverifiedWriteClaim,
  hasExplicitWriteRequest,
  hasFreshLocalStoreLookupQuery,
  refreshPendingAgentRun,
  rejectPendingAgentRun,
  resumeAgentLoop,
  runAgentLoop,
  stripProviderSafetyTags,
} from './agentLoop';
import { createAgentToolRegistry } from '../tools/toolRegistry';
import { createWriteTools } from '../tools/writeTools';
import type { DBData } from '../../../src/types';

const createTestRegistry = (
  runAgentStepImpl: (request: AgentStepRequest) => Promise<AgentStepSuccess>,
): AIProviderRegistry => ({
  get: () => ({
    kind: 'openai-compatible',
    listModels: async () => [],
    validateConnection: async () => ({ surface: 'responses', message: 'ok' }),
    parseInput: async () => ({ surface: 'responses', message: 'ok', rawResult: {} }),
    runChat: async () => ({ surface: 'responses', message: 'ok', text: 'ok' }),
    runAgentStep: runAgentStepImpl,
  }),
});

const createMockToolBus = (
  tools: AgentRegisteredTool[],
  onExecute?: (
    call: { id: string; name: string; args: Record<string, unknown> },
    ctx: AgentToolContext,
  ) => Promise<AgentToolExecutionOutcome> | AgentToolExecutionOutcome,
): AgentToolBus => {
  const byName = new Map(tools.map((tool) => [tool.definition.name, tool]));
  return {
    listDefinitions: (allowedTools) => {
      const list = Array.from(byName.values());
      return (allowedTools
        ? list.filter((tool) => allowedTools.has(tool.definition.name))
        : list
      ).map((tool) => tool.definition);
    },
    getTool: (name) => byName.get(name),
    executeToolCall: async (call, ctx) => {
      if (onExecute) {
        return onExecute(call, ctx);
      }
      const registered = byName.get(call.name);
      if (!registered) {
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `Unknown tool: ${call.name}`,
          recoverable: false,
        };
      }
      return registered.execute(call.args, ctx);
    },
  };
};

const createBaseInput = (overrides: Partial<AgentRunInput> = {}): AgentRunInput => ({
  runId: 'run-test-1',
  sessionId: 'sess-test-1',
  assistantMessageId: 'msg-test-1',
  providerPreset: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  input: '帮我查一下今天的任务',
  nowIso: '2026-12-11T09:30:00+08:00',
  ...overrides,
});

const LIST_TASKS_TOOL: AgentRegisteredTool = {
  definition: {
    name: 'list_tasks',
    description: '查询指定日期任务列表',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        tag: { type: 'string' },
      },
      required: ['date'],
    },
  },
  riskTier: 'read',
  readOnly: true,
  execute: async (args) => ({
    kind: 'ok',
    summary: `查询到 ${String(args.date ?? '今日')} 共 2 条任务`,
    data: { tasks: [{ id: 't1', title: '复习高数' }, { id: 't2', title: '写周报' }] },
  }),
};

const CREATE_TASK_TOOL: AgentRegisteredTool = {
  definition: {
    name: 'create_task',
    description: '创建新任务（Tier B 审批）',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        planDate: { type: 'string' },
      },
      required: ['title'],
    },
  },
  riskTier: 'tier_b',
  readOnly: false,
  execute: async (args, ctx) => {
    const callId = ctx.currentToolCallId ?? 'unknown-call';
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) {
      return {
        kind: 'blocked',
        code: 'invalid_args',
        message: 'title 不能为空',
        recoverable: true,
      };
    }

    if (ctx.approvedToolCallIds?.has(callId)) {
      return {
        kind: 'ok',
        summary: `已创建任务「${title}」`,
        undoToken: `undo_${callId}`,
        mutatedCollections: ['tasks'],
        data: { id: `task_${callId}`, title, planDate: args.planDate ?? '2026-12-11' },
      };
    }

    const draft: AgentPendingActionDraft = {
      toolCallId: callId,
      toolName: 'create_task',
      riskTier: 'tier_b',
      label: `创建任务：${title}`,
      summary: `将在 ${String(args.planDate ?? '2026-12-11')} 创建任务「${title}」`,
      args,
      expectedVersions: [{ collection: 'tasks', entityId: 'collection:tasks', expectedUpdatedAt: 'v1' }],
      idempotencyKey: `idem_${ctx.runId}_${callId}`,
    };
    return { kind: 'needs_approval', draft };
  },
};

const DELETE_TASK_TOOL: AgentRegisteredTool = {
  definition: {
    name: 'delete_task',
    description: '删除任务（Tier B 审批）',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
      },
      required: ['taskId'],
    },
  },
  riskTier: 'tier_b',
  readOnly: false,
  execute: async (args, ctx) => {
    const callId = ctx.currentToolCallId ?? 'unknown-call';
    const taskId = String(args.taskId ?? '');
    if (ctx.approvedToolCallIds?.has(callId)) {
      return {
        kind: 'ok',
        summary: `已删除任务 ${taskId}`,
        mutatedCollections: ['tasks'],
        data: { deletedId: taskId },
      };
    }
    return {
      kind: 'needs_approval',
      draft: {
        toolCallId: callId,
        toolName: 'delete_task',
        riskTier: 'tier_b',
        label: `删除任务 ${taskId}`,
        summary: `将删除任务 ${taskId}`,
        args,
        expectedVersions: [{ collection: 'tasks', entityId: taskId, expectedUpdatedAt: '2026-12-11T08:00:00Z' }],
        idempotencyKey: `idem_${ctx.runId}_${callId}`,
      },
    };
  },
};

const createInMemoryPendingRepo = () => {
  const db = new Database(':memory:');
  ensureSchema(db);
  const pendingRunRepo = createAgentPendingRunRepository(db);
  return { db, pendingRunRepo };
};

describe('agentLoop', () => {
  describe('preflight & Tier 0 entry', () => {
    it('fails preflight cleanly on invalid preset, missing apiKey, missing/placeholder baseUrl, missing model, and blank input', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const stepSpy = vi.fn();
      const registry = createTestRegistry(stepSpy);

      const badPreset = await runAgentLoop(
        createBaseInput({ providerPreset: 'nonexistent-preset' as AgentRunInput['providerPreset'] }),
        { apiKey: 'sk-ok', toolBus, registry },
      );
      expect(badPreset.status).toBe('error');
      expect(badPreset.error?.code).toBe('unknown');

      const missingKey = await runAgentLoop(createBaseInput(), {
        apiKey: '  ',
        toolBus,
        registry,
      });
      expect(missingKey.status).toBe('error');
      expect(missingKey.error?.code).toBe('missing-api-key');

      const missingBaseUrl = await runAgentLoop(createBaseInput({ baseUrl: '' }), {
        apiKey: 'sk-ok',
        toolBus,
        registry,
      });
      expect(missingBaseUrl.status).toBe('error');
      expect(missingBaseUrl.error?.code).toBe('missing-base-url');

      const placeholderBaseUrl = await runAgentLoop(
        createBaseInput({
          providerPreset: 'azure-openai',
          baseUrl: 'https://your-resource.openai.azure.com/openai/v1',
        }),
        { apiKey: 'sk-ok', toolBus, registry },
      );
      expect(placeholderBaseUrl.status).toBe('error');
      expect(placeholderBaseUrl.error?.code).toBe('missing-base-url');

      const missingModel = await runAgentLoop(createBaseInput({ model: '  ' }), {
        apiKey: 'sk-ok',
        toolBus,
        registry,
      });
      expect(missingModel.status).toBe('error');
      expect(missingModel.error?.code).toBe('missing-model');

      const blankInput = await runAgentLoop(createBaseInput({ input: '   ' }), {
        apiKey: 'sk-ok',
        toolBus,
        registry,
      });
      expect(blankInput.status).toBe('error');
      expect(blankInput.error?.code).toBe('missing-input');
      expect(stepSpy).not.toHaveBeenCalled();
    });

    it('returns clarify_required immediately with 0 LLM calls on targetless destructive command', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const stepSpy = vi.fn();

      const result = await runAgentLoop(
        createBaseInput({ input: '把那个任务删掉' }),
        { apiKey: 'sk-ok', toolBus, registry: createTestRegistry(stepSpy) },
      );

      expect(result.ok).toBe(true);
      expect(result.status).toBe('clarify_required');
      expect(result.route).toBe('clarify_first');
      expect(result.clarificationPrompt?.options.length).toBeGreaterThanOrEqual(2);
      expect(stepSpy).not.toHaveBeenCalled();
    });

    it('runs fast_path with tools: undefined, streams deltas cleanly, keeps static systemPrompt intact, and overrides crisis safely', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const capturedRequests: AgentStepRequest[] = [];
      const streamEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];

      const registry = createTestRegistry(async (request) => {
        capturedRequests.push(request);
        request.onDelta?.onReasoningDelta?.('共情思考');
        request.onDelta?.onTextDelta?.('我在这里听你说，');
        request.onDelta?.onTextDelta?.('安全最重要。');
        return {
          surface: 'responses',
          message: 'ok',
          text: '我在这里听你说，安全最重要。',
          reasoning: '共情思考',
          toolCalls: [],
          finishReason: 'stop',
          usage: { promptTokens: 80, completionTokens: 20, cachedInputTokens: 50 },
        };
      });

      const result = await runAgentLoop(
        createBaseInput({
          input: '我真的不想活了，帮我安排今天任务',
          enableStreaming: true,
          activeViewContext: { route: '/tasks', selectedDate: '2026-12-11' },
        }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          systemPrompt: 'STATIC_PREFIX_PROMPT',
          onStreamDelta: (_runId, event) => streamEvents.push(event),
        },
      );

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.route).toBe('fast_path');
      expect(result.emotionLevel).toBe('crisis');
      expect(result.toolTrace).toEqual([]);
      expect(capturedRequests).toHaveLength(1);
      expect(capturedRequests[0].tools).toBeUndefined();
      // Static prefix system prompt MUST NOT be mutated with dynamic tail context!
      expect(capturedRequests[0].systemPrompt).toBe('STATIC_PREFIX_PROMPT');
      const lastUserMsg = capturedRequests[0].messages[capturedRequests[0].messages.length - 1];
      expect(lastUserMsg.content).toContain('[动态运行上下文]');
      expect(lastUserMsg.content).toContain('本说明仅限本轮内部静默约束');
      expect(lastUserMsg.content).toContain('严禁向用户提及');
      expect(lastUserMsg.content).toContain('心理援助');
      expect(streamEvents.map((e) => e.kind)).toEqual([
        'reasoning-delta',
        'text-delta',
        'text-delta',
        'done',
      ]);
      expect(result.usageSummary.steps).toBe(1);
      expect(result.usageSummary.cachedInputTokens).toBe(50);
    });

    it('escalates non-crisis fast_path empty-text tool call attempts to agent_loop and guards against blank bubbles', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const capturedRequests: AgentStepRequest[] = [];
      let callCount = 0;

      const registry = createTestRegistry(async (request) => {
        capturedRequests.push(request);
        callCount += 1;
        if (callCount === 1) {
          // 模拟模型在 fast_path 下输出 DSML 工具调用被剥离后 text 为空
          return {
            surface: 'chat',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-fp-1', name: 'tasks.list', argumentsRaw: '{}' }],
            finishReason: 'stop',
            usage: { promptTokens: 40, completionTokens: 10 },
          };
        }
        if (callCount === 2) {
          return {
            surface: 'chat',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-loop-1', name: 'tasks.list', argumentsRaw: '{}' }],
            finishReason: 'tool_calls',
            usage: { promptTokens: 80, completionTokens: 15 },
          };
        }
        return {
          surface: 'chat',
          message: 'ok',
          text: '已经为你查到了相关记录。',
          toolCalls: [],
          finishReason: 'stop',
          usage: { promptTokens: 90, completionTokens: 12 },
        };
      });

      const result = await runAgentLoop(
        createBaseInput({ input: '你好', enableStreaming: true }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          systemPrompt: 'STATIC_PREFIX_PROMPT',
        },
      );

      expect(result.ok).toBe(true);
      expect(result.route).toBe('agent_loop');
      expect(result.replyText).toBe('已经为你查到了相关记录。');
      expect(capturedRequests[0].tools).toBeUndefined();
      expect(Array.isArray(capturedRequests[1].tools)).toBe(true);
      expect(result.usageSummary.steps).toBe(3);

      // 纯空响应（未产出任何文本或工具调用）必须给出保底中文提示，不能产生空白气泡
      const emptyRegistry = createTestRegistry(async () => ({
        surface: 'chat',
        message: 'ok',
        text: '   ',
        toolCalls: [],
        finishReason: 'stop',
        usage: { promptTokens: 20, completionTokens: 0 },
      }));
      const emptyStreams: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      const fallbackResult = await runAgentLoop(
        createBaseInput({ input: '你好', enableStreaming: true }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry: emptyRegistry,
          systemPrompt: 'STATIC_PREFIX_PROMPT',
          onStreamDelta: (_runId, event) => emptyStreams.push(event),
        },
      );
      expect(fallbackResult.ok).toBe(true);
      expect(fallbackResult.replyText).toContain('我刚刚没有整理出完整回复');
      expect(emptyStreams.some((e) => e.kind === 'text-delta' && e.payload.includes('我刚刚没有整理出完整回复'))).toBe(true);
    });
  });

  describe('agent_loop mechanics, budgets, dedup cache, stagnation & self-repair', () => {
    it('executes multi-step tool loop, freezes tool definitions, preserves static systemPrompt, and reaches soft landing at maxSteps - 1', async () => {
      const toolBus = createMockToolBus([CREATE_TASK_TOOL, LIST_TASKS_TOOL]);
      const requests: AgentStepRequest[] = [];
      let callCount = 0;

      const registry = createTestRegistry(async (request) => {
        requests.push(request);
        callCount += 1;
        if (callCount === 1) {
          return {
            surface: 'responses',
            message: 'step1',
            text: '',
            toolCalls: [{
              id: 'c1',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-11"}',
              argumentsParsed: { date: '2026-12-11' },
            }],
            finishReason: 'tool_calls',
            usage: { promptTokens: 200, completionTokens: 20, cachedInputTokens: 100 },
          };
        }
        if (callCount === 2) {
          // Return another read with a different arg so step 2 (maxSteps=3 -> index 2) hits soft landing
          return {
            surface: 'responses',
            message: 'step2',
            text: '',
            toolCalls: [{
              id: 'c2',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-12"}',
              argumentsParsed: { date: '2026-12-12' },
            }],
            finishReason: 'tool_calls',
            usage: { promptTokens: 240, completionTokens: 22, cachedInputTokens: 180 },
          };
        }
        return {
          surface: 'responses',
          message: 'step3',
          text: '今天有复习高数和写周报两项任务，明天暂无任务。',
          toolCalls: [],
          finishReason: 'stop',
          usage: { promptTokens: 260, completionTokens: 30, cachedInputTokens: 210 },
        };
      });

      const result = await runAgentLoop(
        createBaseInput({ maxSteps: 3 }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          systemPrompt: 'STATIC_AGENT_PREFIX',
        },
      );

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.replyText).toContain('复习高数');
      expect(result.toolTrace).toHaveLength(2);
      expect(result.usageSummary).toMatchObject({
        promptTokens: 700,
        completionTokens: 72,
        cachedInputTokens: 490,
        steps: 3,
      });

      // All steps receive exact same static systemPrompt; steps 0 & 1 have sorted frozen tools
      expect(requests.map((r) => r.systemPrompt)).toEqual([
        'STATIC_AGENT_PREFIX',
        'STATIC_AGENT_PREFIX',
        'STATIC_AGENT_PREFIX',
      ]);
      expect(requests[0].tools?.map((t) => t.name)).toEqual(['create_task', 'list_tasks']);
      expect(requests[1].tools?.map((t) => t.name)).toEqual(['create_task', 'list_tasks']);
      // Soft landing at step === maxSteps - 1 preserves frozen tools prefix + toolChoice: 'none' (KV Prefix Cache)
      expect(requests[2].tools?.map((t) => t.name)).toEqual(['create_task', 'list_tasks']);
      expect(requests[2].toolChoice).toBe('none');
    });

    it('stops cleanly when wall-clock budgetMs is exceeded between steps', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      let stepIndex = 0;

      const registry = createTestRegistry(async () => {
        stepIndex += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          surface: 'responses',
          message: 'ok',
          text: '',
          toolCalls: [{
            id: `c_${stepIndex}`,
            name: 'list_tasks',
            argumentsRaw: '{"date":"2026-12-11"}',
            argumentsParsed: { date: '2026-12-11' },
          }],
          finishReason: 'tool_calls',
        };
      });

      const result = await runAgentLoop(
        createBaseInput({ maxSteps: 6 }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          budgetMs: 10,
        },
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe('error');
      expect(result.error?.code).toBe('budget_exceeded');
      expect(stepIndex).toBe(1);
      expect(result.replyText).toContain('查询到 2026-12-11 共 2 条任务');
      expect(result.replyText).not.toContain('list_tasks');
    });

    it('LM-034: passes remaining budgetMs as totalDeadlineTimeoutMs to streaming runAgentStep', async () => {
      const capturedDeadlines: Array<number | undefined> = [];
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const registry = createTestRegistry(async (req) => {
        capturedDeadlines.push(req.totalDeadlineTimeoutMs);
        return {
          surface: 'responses',
          message: 'ok',
          text: '完成',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const result = await runAgentLoop(
        createBaseInput({ maxSteps: 3, enableStreaming: true }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          budgetMs: 8_000,
        },
      );

      expect(result.ok).toBe(true);
      expect(capturedDeadlines[0]).toBeGreaterThan(0);
      expect(capturedDeadlines[0]!).toBeLessThanOrEqual(8_000);
    });

    it('deduplicates repeated read-only calls using canonicalized args cache and marks fromCache: true', async () => {
      const executeSpy = vi.fn(async () => ({
        kind: 'ok' as const,
        summary: '查到 2 条任务',
        data: [{ id: 't1' }],
      }));
      const toolBus = createMockToolBus([LIST_TASKS_TOOL], executeSpy);
      let llmStep = 0;

      const registry = createTestRegistry(async () => {
        llmStep += 1;
        if (llmStep === 1) {
          return {
            surface: 'responses',
            message: 'step1',
            text: '',
            toolCalls: [{
              id: 'c1',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-11","tag":"study"}',
              argumentsParsed: { date: '2026-12-11', tag: 'study' },
            }],
            finishReason: 'tool_calls',
          };
        }
        if (llmStep === 2) {
          return {
            surface: 'responses',
            message: 'step2',
            text: '',
            // Keys in reverse order -> identical canonical signature!
            toolCalls: [{
              id: 'c2',
              name: 'list_tasks',
              argumentsRaw: '{"tag":"study","date":"2026-12-11"}',
              argumentsParsed: { tag: 'study', date: '2026-12-11' },
            }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'done',
          text: '已完成查询。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const result = await runAgentLoop(createBaseInput(), {
        apiKey: 'sk-ok',
        toolBus,
        registry,
      });

      expect(result.status).toBe('completed');
      expect(executeSpy).toHaveBeenCalledTimes(1);
      expect(result.toolTrace).toHaveLength(2);
      expect(result.toolTrace[0].fromCache).toBe(false);
      expect(result.toolTrace[1].fromCache).toBe(true);
    });

    it('breaks consecutive repeat loops (>= 2 repeats) and A->B->A->B ping-pong loops cleanly', async () => {
      const executeSpy = vi.fn(async (call) => ({
        kind: 'ok' as const,
        summary: `ran ${call.name}`,
        data: {},
      }));
      const toolBus = createMockToolBus([LIST_TASKS_TOOL], executeSpy);
      const seenRequests: AgentStepRequest[] = [];

      // Case 1: consecutive A -> A -> A forces final answer on step 3
      let stepRepeat = 0;
      const repeatResult = await runAgentLoop(createBaseInput({ maxSteps: 8 }), {
        apiKey: 'sk-ok',
        toolBus,
        registry: createTestRegistry(async (req) => {
          seenRequests.push(req);
          stepRepeat += 1;
          if (req.toolChoice === 'none') {
            return {
              surface: 'responses',
              message: 'forced',
              text: '我已停止重复查询并整理出结论。',
              toolCalls: [],
              finishReason: 'stop',
            };
          }
          return {
            surface: 'responses',
            message: `repeat_${stepRepeat}`,
            text: '',
            toolCalls: [{
              id: `rep_${stepRepeat}`,
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-11"}',
              argumentsParsed: { date: '2026-12-11' },
            }],
            finishReason: 'tool_calls',
          };
        }),
      });

      expect(repeatResult.status).toBe('completed');
      expect(repeatResult.replyText).toContain('停止重复');
      expect(seenRequests.length).toBe(4);
      expect(seenRequests[3].tools?.map((t) => t.name)).toEqual(['list_tasks']);
      expect(seenRequests[3].toolChoice).toBe('none');

      // Case 2: ping-pong A -> B -> A -> B (depth 4)
      const toolB: AgentRegisteredTool = {
        ...LIST_TASKS_TOOL,
        definition: { ...LIST_TASKS_TOOL.definition, name: 'get_sleep' },
      };
      const pingPongBus = createMockToolBus([LIST_TASKS_TOOL, toolB], executeSpy);
      const ppRequests: AgentStepRequest[] = [];
      let ppStep = 0;

      const pingPongResult = await runAgentLoop(createBaseInput({ maxSteps: 10 }), {
        apiKey: 'sk-ok',
        toolBus: pingPongBus,
        registry: createTestRegistry(async (req) => {
          ppRequests.push(req);
          ppStep += 1;
          if (req.toolChoice === 'none') {
            return {
              surface: 'responses',
              message: 'pp-final',
              text: '已终止交替循环并汇总答案。',
              toolCalls: [],
              finishReason: 'stop',
            };
          }
          const name = ppStep % 2 === 1 ? 'list_tasks' : 'get_sleep';
          return {
            surface: 'responses',
            message: `pp_${ppStep}`,
            text: '',
            toolCalls: [{
              id: `pp_${ppStep}`,
              name,
              argumentsRaw: '{"date":"2026-12-11"}',
              argumentsParsed: { date: '2026-12-11' },
            }],
            finishReason: 'tool_calls',
          };
        }),
      });

      expect(pingPongResult.status).toBe('completed');
      expect(pingPongResult.replyText).toContain('汇总答案');
      expect(ppRequests.length).toBe(5);
      expect(ppRequests[4].tools?.map((t) => t.name)).toEqual(['get_sleep', 'list_tasks']);
      expect(ppRequests[4].toolChoice).toBe('none');
    });

    it('supports recoverable arg validation self-repair and stops after >= 3 consecutive tool failures', async () => {
      const toolBus = createMockToolBus([CREATE_TASK_TOOL, LIST_TASKS_TOOL]);
      const requests: AgentStepRequest[] = [];

      // First: parseError on step 0 -> self-repair guidance -> succeeds on step 1
      let repairStep = 0;
      const repairedResult = await runAgentLoop(
        createBaseInput({ input: '帮我查今天任务' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry: createTestRegistry(async (req) => {
            requests.push(req);
            repairStep += 1;
            if (repairStep === 1) {
              return {
                surface: 'responses',
                message: 'bad-json',
                text: '',
                toolCalls: [{
                  id: 'bad_1',
                  name: 'list_tasks',
                  argumentsRaw: '{"date":',
                  parseError: 'Unexpected end of JSON input',
                }],
                finishReason: 'tool_calls',
              };
            }
            if (repairStep === 2) {
              return {
                surface: 'responses',
                message: 'fixed',
                text: '',
                toolCalls: [{
                  id: 'good_1',
                  name: 'list_tasks',
                  argumentsRaw: '{"date":"2026-12-11"}',
                  argumentsParsed: { date: '2026-12-11' },
                }],
                finishReason: 'tool_calls',
              };
            }
            return {
              surface: 'responses',
              message: 'done',
              text: '修正参数后查到 2 条任务。',
              toolCalls: [],
              finishReason: 'stop',
            };
          }),
        },
      );

      expect(repairedResult.status).toBe('completed');
      expect(repairedResult.replyText).toContain('修正参数后');
      const repairToolMsg = requests[1].messages.find((m) => m.role === 'tool') as Extract<AgentMessage, { role: 'tool' }>;
      expect(repairToolMsg.content).toContain('invalid_args');
      expect(repairToolMsg.content).toContain('重新调用该工具');

      // Second: >= 3 consecutive failures break loop and force final response with tools: []
      const failRequests: AgentStepRequest[] = [];
      let failStep = 0;
      const failBus = createMockToolBus([LIST_TASKS_TOOL], async () => ({
        kind: 'blocked',
        code: 'error',
        message: '数据库连接失败',
        recoverable: false,
      }));

      const failBreakResult = await runAgentLoop(
        createBaseInput({ maxSteps: 8 }),
        {
          apiKey: 'sk-ok',
          toolBus: failBus,
          registry: createTestRegistry(async (req) => {
            failRequests.push(req);
            failStep += 1;
            if (req.toolChoice === 'none') {
              return {
                surface: 'responses',
                message: 'transparent',
                text: '由于连续查询失败，目前无法读取任务列表。',
                toolCalls: [],
                finishReason: 'stop',
              };
            }
            return {
              surface: 'responses',
              message: `fail_${failStep}`,
              text: '',
              toolCalls: [{
                id: `f_${failStep}`,
                name: 'list_tasks',
                argumentsRaw: `{"date":"2026-12-1${failStep}"}`,
                argumentsParsed: { date: `2026-12-1${failStep}` },
              }],
              finishReason: 'tool_calls',
            };
          }),
        },
      );

      expect(failBreakResult.status).toBe('completed');
      expect(failBreakResult.replyText).toContain('无法读取任务列表');
      expect(failRequests.length).toBe(4);
      expect(failRequests[3].tools?.map((t) => t.name)).toEqual(['list_tasks']);
      expect(failRequests[3].toolChoice).toBe('none');
    });
  });

  describe('cancellation (AbortSignal) integrity', () => {
    it('aborts cleanly before step, inside step, and between multi-tool calls without saving dangling checkpoint', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const events: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];

      // 1. Pre-aborted signal before runAgentStep
      const preController = new AbortController();
      preController.abort();
      const stepSpy = vi.fn();
      const preRes = await runAgentLoop(createBaseInput({ runId: 'run-cancel-pre' }), {
        apiKey: 'sk-ok',
        toolBus: createMockToolBus([LIST_TASKS_TOOL]),
        registry: createTestRegistry(stepSpy),
        pendingRunRepo,
        signal: preController.signal,
        onStreamDelta: (_id, evt) => events.push(evt),
      });
      expect(preRes.status).toBe('cancelled');
      expect(stepSpy).not.toHaveBeenCalled();
      expect(events[0]?.kind).toBe('error');

      // 2. Abort inside runAgentStep
      const midController = new AbortController();
      const midRes = await runAgentLoop(createBaseInput({ runId: 'run-cancel-mid' }), {
        apiKey: 'sk-ok',
        toolBus: createMockToolBus([LIST_TASKS_TOOL]),
        registry: createTestRegistry(async (req) => {
          midController.abort();
          if (req.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          return { surface: 'responses', message: 'never', text: '', toolCalls: [], finishReason: 'stop' };
        }),
        pendingRunRepo,
        signal: midController.signal,
      });
      expect(midRes.status).toBe('cancelled');

      // 3. Abort between multiple tool calls in a single assistant turn (even if a Tier B tool is in the batch)
      const batchController = new AbortController();
      let executedReads = 0;
      const batchBus = createMockToolBus([LIST_TASKS_TOOL, CREATE_TASK_TOOL], async (call, ctx) => {
        if (call.name === 'list_tasks') {
          executedReads += 1;
          batchController.abort();
          return { kind: 'ok', summary: 'ok', data: [] };
        }
        return CREATE_TASK_TOOL.execute(call.args, ctx);
      });

      const batchRes = await runAgentLoop(
        createBaseInput({ runId: 'run-cancel-batch', input: '查任务并创建一个新任务' }),
        {
          apiKey: 'sk-ok',
          toolBus: batchBus,
          pendingRunRepo,
          signal: batchController.signal,
          registry: createTestRegistry(async () => ({
            surface: 'responses',
            message: 'tools',
            text: '',
            toolCalls: [
              {
                id: 'tc_read',
                name: 'list_tasks',
                argumentsRaw: '{"date":"2026-12-11"}',
                argumentsParsed: { date: '2026-12-11' },
              },
              {
                id: 'tc_write',
                name: 'create_task',
                argumentsRaw: '{"title":"买牛奶"}',
                argumentsParsed: { title: '买牛奶' },
              },
            ],
            finishReason: 'tool_calls',
          })),
        },
      );

      expect(executedReads).toBe(1);
      expect(batchRes.status).toBe('cancelled');
      // Must NOT persist awaiting_approval checkpoint on cancelled turn!
      expect(pendingRunRepo.getPendingRun('run-cancel-batch')).toBeNull();

      db.close();
    });
  });

  describe('Tier B HITL pause, SQLite checkpoint, resume & reject lifecycle', () => {
    it('executes safe reads first in mixed batch, pauses with awaiting_approval checkpoint, and resumes with partial approval + modified args', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const executionLog: string[] = [];
      const streamEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];

      const toolBus = createMockToolBus(
        [CREATE_TASK_TOOL, DELETE_TASK_TOOL, LIST_TASKS_TOOL],
        async (call, ctx) => {
          executionLog.push(`${call.name}:${call.id}:${ctx.approvedToolCallIds ? 'approved' : 'initial'}`);
          if (call.name === 'list_tasks') {
            return LIST_TASKS_TOOL.execute(call.args, ctx);
          }
          if (call.name === 'create_task') {
            return CREATE_TASK_TOOL.execute(call.args, ctx);
          }
          return DELETE_TASK_TOOL.execute(call.args, ctx);
        },
      );

      const capturedRequests: AgentStepRequest[] = [];
      let llmStep = 0;
      const registry = createTestRegistry(async (req) => {
        capturedRequests.push(req);
        llmStep += 1;
        if (llmStep === 1) {
          // Mixed batch: Tier B create_task BEFORE safe read list_tasks, plus second Tier B delete_task
          return {
            surface: 'responses',
            message: 'pause-batch',
            text: '我先查了一下列表，并准备创建和删除任务，请确认。',
            toolCalls: [
              {
                id: 'tc_create',
                name: 'create_task',
                argumentsRaw: '{"title":"旧标题","planDate":"2026-12-11"}',
                argumentsParsed: { title: '旧标题', planDate: '2026-12-11' },
              },
              {
                id: 'tc_read',
                name: 'list_tasks',
                argumentsRaw: '{"date":"2026-12-11"}',
                argumentsParsed: { date: '2026-12-11' },
              },
              {
                id: 'tc_delete',
                name: 'delete_task',
                argumentsRaw: '{"taskId":"t2"}',
                argumentsParsed: { taskId: 't2' },
              },
            ],
            finishReason: 'tool_calls',
            usage: { promptTokens: 300, completionTokens: 45, cachedInputTokens: 120 },
          };
        }

        return {
          surface: 'responses',
          message: 'resumed-final',
          text: '已按你的确认创建「新标题」，并取消了删除任务 t2。',
          toolCalls: [],
          finishReason: 'stop',
          usage: { promptTokens: 420, completionTokens: 35, cachedInputTokens: 300 },
        };
      });

      const pauseResult = await runAgentLoop(
        createBaseInput({
          runId: 'run-hitl-1',
          input: '帮我查今天任务，然后创建任务并删掉 t2',
          nowIso: '2026-12-11T10:00:00.000Z',
        }),
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          onStreamDelta: (_id, evt) => streamEvents.push(evt),
        },
      );

      expect(pauseResult.ok).toBe(true);
      expect(pauseResult.status).toBe('awaiting_approval');
      expect(pauseResult.pendingActions).toHaveLength(2);
      expect(pauseResult.pendingActions?.map((d) => d.toolCallId)).toEqual(['tc_create', 'tc_delete']);
      // Safe read MUST execute FIRST before Tier B drafts
      expect(executionLog[0]).toBe('list_tasks:tc_read:initial');
      expect(streamEvents.some((e) => e.kind === 'proposal-created')).toBe(true);

      // Verify real SQLite v2 checkpoint row
      const savedRow = pendingRunRepo.getPendingRun('run-hitl-1');
      expect(savedRow).not.toBeNull();
      expect(savedRow?.status).toBe('awaiting_approval');
      expect(savedRow?.expiresAt).toBe('2026-12-12T10:00:00.000Z');
      expect(savedRow?.idempotencyKey).toBe('idem_run-hitl-1_tc_create');
      expect(savedRow?.expectedVersions).toHaveLength(2);

      // Resume approving only tc_create with modified title, rejecting tc_delete
      const verifyVersionsSpy = vi.fn(async (_versions: AgentExpectedVersion[]) => ({ ok: true as const }));
      const resumeResult = await resumeAgentLoop(
        {
          runId: 'run-hitl-1',
          approvedToolCallIds: ['tc_create'],
          modifiedArgsByToolCallId: { tc_create: { title: '新标题' } },
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T10:05:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          verifyExpectedVersions: verifyVersionsSpy,
          registry,
        },
      );

      expect(verifyVersionsSpy).toHaveBeenCalledTimes(1);
      expect(verifyVersionsSpy.mock.calls[0]?.[0]).toEqual([
        { collection: 'tasks', entityId: 'collection:tasks', expectedUpdatedAt: 'v1' },
      ]);
      expect(resumeResult.ok).toBe(true);
      expect(resumeResult.status).toBe('completed');
      expect(resumeResult.replyText).toContain('新标题');
      expect(pendingRunRepo.getPendingRun('run-hitl-1')?.status).toBe('resumed');

      // Delete tool was NOT re-executed on resume; create_task executed once with approved context
      expect(executionLog.filter((item) => item.startsWith('delete_task') && item.endsWith(':approved'))).toHaveLength(0);
      expect(executionLog.filter((item) => item.startsWith('create_task') && item.endsWith(':approved'))).toHaveLength(1);

      // Next LLM step received complete 1-to-1 tool messages in exact pausedAssistantMessage.toolCalls order!
      const resumedMessages = capturedRequests[1].messages;
      const toolMsgs = resumedMessages.filter(
        (m): m is Extract<AgentMessage, { role: 'tool' }> => m.role === 'tool',
      );
      expect(toolMsgs.map((m) => m.toolCallId)).toEqual(['tc_create', 'tc_read', 'tc_delete']);
      expect(toolMsgs[0].content).toContain('新标题');
      expect(toolMsgs[1].content).toContain('复习高数');
      expect(toolMsgs[2].content).toContain('用户取消执行该操作');

      expect(resumeResult.usageSummary.steps).toBe(2);
      expect(resumeResult.usageSummary.promptTokens).toBe(720);

      db.close();
    });

    it('prevents concurrent double execution on parallel resumeAgentLoop calls via atomic SQLite lock', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const approvedExecutions: string[] = [];

      const toolBus = createMockToolBus([CREATE_TASK_TOOL], async (call, ctx) => {
        if (ctx.approvedToolCallIds?.has(call.id)) {
          approvedExecutions.push(call.id);
        }
        return CREATE_TASK_TOOL.execute(call.args, ctx);
      });

      const registry = createTestRegistry(async (req) => {
        const hasToolOutputs = req.messages.some((m) => m.role === 'tool');
        if (!hasToolOutputs) {
          return {
            surface: 'responses',
            message: 'pause',
            text: '',
            toolCalls: [{
              id: 'tc_race',
              name: 'create_task',
              argumentsRaw: '{"title":"防并发任务"}',
              argumentsParsed: { title: '防并发任务' },
            }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'done',
          text: '已完成',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      await runAgentLoop(
        createBaseInput({ runId: 'run-race-hitl', input: '创建一个任务', nowIso: '2026-12-11T10:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      const resumeInput = {
        runId: 'run-race-hitl',
        providerPreset: 'openai' as const,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        nowIso: '2026-12-11T10:01:00.000Z',
      };

      const [r1, r2] = await Promise.all([
        resumeAgentLoop(resumeInput, { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry }),
        resumeAgentLoop(resumeInput, { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry }),
      ]);

      const successes = [r1, r2].filter((r) => r.ok);
      const failures = [r1, r2].filter((r) => !r.ok);

      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect(['concurrent_resume', 'already_resolved']).toContain(failures[0].error?.code);
      expect(approvedExecutions).toEqual(['tc_race']);

      db.close();
    });

    it('blocks resume on version_conflict, not_found, expired TTL, and already_resolved without executing writes', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const writeSpy = vi.fn();

      const toolBus = createMockToolBus([CREATE_TASK_TOOL], async (call, ctx) => {
        if (ctx.approvedToolCallIds?.has(call.id)) {
          writeSpy();
        }
        return CREATE_TASK_TOOL.execute(call.args, ctx);
      });

      const registry = createTestRegistry(async () => ({
        surface: 'responses',
        message: 'pause',
        text: '',
        toolCalls: [{
          id: 'tc_v',
          name: 'create_task',
          argumentsRaw: '{"title":"版本检测任务"}',
          argumentsParsed: { title: '版本检测任务' },
        }],
        finishReason: 'tool_calls',
      }));

      // 1. not_found
      const missingRes = await resumeAgentLoop(
        {
          runId: 'missing-run',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      expect(missingRes.ok).toBe(false);
      expect(missingRes.error?.code).toBe('not_found');

      // 2. expired TTL (> 24h)
      await runAgentLoop(
        createBaseInput({ runId: 'run-ttl', input: '创建任务', nowIso: '2026-12-10T08:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      const expiredRes = await resumeAgentLoop(
        {
          runId: 'run-ttl',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:00:01.000Z',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      expect(expiredRes.ok).toBe(false);
      expect(expiredRes.error?.code).toBe('expired');
      expect(pendingRunRepo.getPendingRun('run-ttl')?.status).toBe('expired');

      // 3. version_conflict aborts BEFORE executing approved Tier B write
      await runAgentLoop(
        createBaseInput({ runId: 'run-conflict', input: '创建任务', nowIso: '2026-12-11T08:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      const conflictRes = await resumeAgentLoop(
        {
          runId: 'run-conflict',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:05:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions: async () => ({
            ok: false,
            conflicts: [{ collection: 'tasks', entityId: 'collection:tasks', reason: '外部已更新' }],
          }),
        },
      );
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.error?.code).toBe('version_conflict');
      expect(writeSpy).not.toHaveBeenCalled();

      // 4. rejectPendingAgentRun -> subsequent resume returns already_resolved
      await runAgentLoop(
        createBaseInput({ runId: 'run-reject', input: '创建任务', nowIso: '2026-12-11T09:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      const rejectRes = await rejectPendingAgentRun(
        { runId: 'run-reject', reason: '用户放弃创建', nowIso: '2026-12-11T09:01:00.000Z' },
        { pendingRunRepo },
      );
      expect(rejectRes).toEqual({
        ok: true,
        runId: 'run-reject',
        status: 'rejected',
        message: '已拒绝待审批操作：用户放弃创建',
      });

      const doubleReject = await rejectPendingAgentRun(
        { runId: 'run-reject', nowIso: '2026-12-11T09:02:00.000Z' },
        { pendingRunRepo },
      );
      expect(doubleReject.ok).toBe(false);
      expect(doubleReject.status).toBe('status_mismatch');

      const resumeAfterReject = await resumeAgentLoop(
        {
          runId: 'run-reject',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T09:03:00.000Z',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      expect(resumeAfterReject.ok).toBe(false);
      expect(resumeAfterReject.error?.code).toBe('already_resolved');
      expect(writeSpy).not.toHaveBeenCalled();

      db.close();
    });

    it('recovers from blocked invalid_args via self-repair guidance, runs Tier A writes before Tier B pause, and defers non-Tier-A follow-ups until resume (ISS-029)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const tierATool: AgentRegisteredTool = {
        definition: {
          name: 'log_water',
          description: '记录饮水（Tier A）',
          parameters: {
            type: 'object',
            properties: { amountMl: { type: 'number' } },
            required: ['amountMl'],
          },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => ({
          kind: 'ok',
          summary: `已记录饮水 ${String(args.amountMl ?? 0)}ml`,
          mutatedCollections: ['waterRecords'],
          data: { amountMl: args.amountMl },
        }),
      };

      const executedLog: string[] = [];
      const toolBus = createMockToolBus([CREATE_TASK_TOOL, tierATool], async (call, ctx) => {
        executedLog.push(`${call.name}:${call.id}:${ctx.approvedToolCallIds ? 'resume' : 'initial'}`);
        if (call.name === 'create_task') {
          return CREATE_TASK_TOOL.execute(call.args, ctx);
        }
        if (call.name === 'log_water') {
          return tierATool.execute(call.args, ctx);
        }
        return {
          kind: 'ok',
          summary: '已执行批后跟进动作',
          data: { ok: true },
        };
      });

      const requests: AgentStepRequest[] = [];
      let llmStep = 0;
      const registry = createTestRegistry(async (req) => {
        requests.push(req);
        llmStep += 1;
        if (llmStep === 1) {
          // Empty title triggers recoverable invalid_args blocked outcome
          return {
            surface: 'responses',
            message: 'bad-args',
            text: '',
            toolCalls: [{
              id: 'tc_bad_title',
              name: 'create_task',
              argumentsRaw: '{"title":""}',
              argumentsParsed: { title: '' },
            }],
            finishReason: 'tool_calls',
          };
        }
        if (llmStep === 2) {
          // Fixed args + Tier A log_water + non-Tier-A deferred follow-up in the same turn
          return {
            surface: 'responses',
            message: 'fixed-plus-tier-a',
            text: '已先记录饮水，请确认创建任务。',
            toolCalls: [
              {
                id: 'tc_create_ok',
                name: 'create_task',
                argumentsRaw: '{"title":"补充蛋白粉"}',
                argumentsParsed: { title: '补充蛋白粉' },
              },
              {
                id: 'tc_water',
                name: 'log_water',
                argumentsRaw: '{"amountMl":250}',
                argumentsParsed: { amountMl: 250 },
              },
              {
                id: 'tc_followup',
                name: 'post_approval_sync',
                argumentsRaw: '{}',
                argumentsParsed: {},
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'final',
          text: '已创建任务「补充蛋白粉」并记录 250ml 饮水。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const pauseRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-repair-defer',
          input: '帮我新建任务并记一杯 250ml 水',
          nowIso: '2026-12-11T11:00:00.000Z',
        }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(pauseRes.status).toBe('awaiting_approval');
      // Self-repair guidance was fed into step 2!
      const repairMsg = requests[1].messages.find((m) => m.role === 'tool') as Extract<AgentMessage, { role: 'tool' }>;
      expect(repairMsg.content).toContain('title 不能为空');
      expect(repairMsg.content).toContain('修正参数');
      // Pass 2 ran Tier A immediately, while unregistered/hallucinated tool is immediately rejected (no dead deferredToolCalls)
      expect(executedLog).toContain('log_water:tc_water:initial');
      expect(executedLog.some((e) => e.startsWith('post_approval_sync:'))).toBe(false);
      expect(pauseRes.toolTrace.find((t) => t.toolCallId === 'tc_followup')).toMatchObject({
        status: 'blocked',
        errorCode: 'not_found',
      });

      const resumeRes = await resumeAgentLoop(
        {
          runId: 'run-repair-defer',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T11:02:00.000Z',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(resumeRes.status).toBe('completed');
      expect(resumeRes.replyText).toContain('250ml');
      expect(executedLog.some((e) => e.startsWith('post_approval_sync:'))).toBe(false);

      const finalReqTools = requests[2].messages.filter(
        (m): m is Extract<AgentMessage, { role: 'tool' }> => m.role === 'tool',
      );
      expect(finalReqTools.map((m) => m.toolCallId)).toEqual(['tc_bad_title', 'tc_create_ok', 'tc_water', 'tc_followup']);

      db.close();
    });

    it('builds non-empty fallback replyText when mixed Tier A + Tier B + deferred batch pauses with empty model text', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const waterSetAmountTool: AgentRegisteredTool = {
        definition: {
          name: 'water.setAmount',
          description: '设置今日饮水量（Tier A）',
          parameters: {
            type: 'object',
            properties: { amountMl: { type: 'number' } },
            required: ['amountMl'],
          },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => ({
          kind: 'ok',
          summary: `已将今日饮水量设为 ${String(args.amountMl ?? 0)}ml`,
          mutatedCollections: ['waterRecords'],
          data: { amountMl: args.amountMl },
        }),
      };

      const sleepUpsertTool: AgentRegisteredTool = {
        definition: {
          name: 'sleep.upsert',
          description: '记录睡眠（Tier B 审批）',
          parameters: {
            type: 'object',
            properties: { bedTime: { type: 'string' }, wakeTime: { type: 'string' } },
            required: ['bedTime', 'wakeTime'],
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'unknown-call';
          if (ctx.approvedToolCallIds?.has(callId)) {
            return {
              kind: 'ok',
              summary: '已保存睡眠记录',
              mutatedCollections: ['sleepRecords'],
              data: args,
            };
          }
          return {
            kind: 'needs_approval',
            draft: {
              toolCallId: callId,
              toolName: 'sleep.upsert',
              riskTier: 'tier_b',
              label: '记录昨晚睡眠',
              summary: `将记录 ${String(args.bedTime ?? '')}-${String(args.wakeTime ?? '')} 的睡眠`,
              args,
              expectedVersions: [{ collection: 'sleepRecords', entityId: 'collection:sleepRecords', expectedUpdatedAt: 'v1' }],
              idempotencyKey: `idem_${ctx.runId}_${callId}`,
            },
          };
        },
      };

      const dietLogTool: AgentRegisteredTool = {
        definition: {
          name: 'diet.log',
          description: '记录饮食（Tier A）',
          parameters: {
            type: 'object',
            properties: { note: { type: 'string' } },
            required: ['note'],
          },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => ({
          kind: 'ok',
          summary: `已记录饮食 ${String(args.note ?? '')}`,
          mutatedCollections: ['dietRecords'],
          data: args,
        }),
      };

      const toolBus = createMockToolBus([waterSetAmountTool, sleepUpsertTool, dietLogTool]);
      const registry = createTestRegistry(async () => ({
        surface: 'responses',
        message: 'mixed-pause-empty-text',
        text: '',
        toolCalls: [
          {
            id: 'tc_water_first',
            name: 'water.setAmount',
            argumentsRaw: '{"amountMl":500}',
            argumentsParsed: { amountMl: 500 },
          },
          {
            id: 'tc_sleep_approval',
            name: 'sleep.upsert',
            argumentsRaw: '{"bedTime":"23:30","wakeTime":"07:30"}',
            argumentsParsed: { bedTime: '23:30', wakeTime: '07:30' },
          },
          {
            id: 'tc_diet_tier_a',
            name: 'diet.log',
            argumentsRaw: '{"note":"全麦面包"}',
            argumentsParsed: { note: '全麦面包' },
          },
          {
            id: 'tc_followup_deferred',
            name: 'custom.afterApproval',
            argumentsRaw: '{}',
            argumentsParsed: {},
          },
        ],
        finishReason: 'tool_calls',
      }));

      const result = await runAgentLoop(
        createBaseInput({
          runId: 'run-mixed-empty-text',
          input: '把今天喝水记成 500ml，再记昨晚 23:30 到 07:30 睡觉，顺便记一下早餐吃了全麦面包',
          nowIso: '2026-12-11T12:00:00.000Z',
        }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(result.ok).toBe(true);
      expect(result.status).toBe('awaiting_approval');
      expect(result.replyText.trim().length).toBeGreaterThan(0);
      expect(result.replyText).toContain('已先为你完成：已将今日饮水量设为 500ml、已记录饮食 全麦面包。');
      expect(result.replyText).toContain('以下操作需要你确认后才会执行：记录昨晚睡眠（将记录 23:30-07:30 的睡眠）。');
      expect(result.toolTrace.find((t) => t.toolCallId === 'tc_followup_deferred')).toMatchObject({
        status: 'blocked',
        errorCode: 'not_found',
      });
      expect(result.replyText).not.toContain('diet.log');

      db.close();
    });

    it('executes Tier A task.create immediately before pausing on Tier B tasks.batch_reschedule and keeps Chinese labels (ISS-029)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();

      const rescheduleTool: AgentRegisteredTool = {
        definition: {
          name: 'tasks.batch_reschedule',
          description: '批量改期（Tier B）',
          parameters: { type: 'object', properties: {}, required: [] },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async () => ({
          kind: 'needs_approval',
          draft: {
            toolCallId: 'tc_resched',
            toolName: 'tasks.batch_reschedule',
            riskTier: 'tier_b',
            label: '批量改期任务',
            summary: '修改高数作业第一章日期',
            args: {},
            expectedVersions: [],
            idempotencyKey: 'idem_resched',
          },
        }),
      };

      const createTaskTool: AgentRegisteredTool = {
        definition: {
          name: 'task.create',
          description: '新建任务',
          parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: '已新建待办「背英语单词」', mutatedCollections: ['tasks'], data: {} }),
      };

      const toolBus = createMockToolBus([rescheduleTool, createTaskTool]);
      const registry = createTestRegistry(async () => ({
        surface: 'responses',
        message: 'tier-a-before-tier-b',
        text: '',
        toolCalls: [
          { id: 'tc_resched', name: 'tasks.batch_reschedule', argumentsRaw: '{}', argumentsParsed: {} },
          { id: 'tc_create', name: 'task.create', argumentsRaw: '{"title":"背英语单词"}', argumentsParsed: { title: '背英语单词' } },
        ],
        finishReason: 'tool_calls',
      }));

      const result = await runAgentLoop(
        createBaseInput({ runId: 'run-tier-a-3pass-cn', input: '改期并建待办', nowIso: '2026-12-11T12:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(result.status).toBe('awaiting_approval');
      expect(result.replyText).toContain('已先为你完成：已新建待办「背英语单词」。');
      expect(result.replyText).toContain('批量改期任务');
      expect(result.replyText).not.toContain('task.create');
      expect(result.replyText).not.toContain('tasks.batch_reschedule');

      db.close();
    });

    it('detects genuine fake-save claims with a single silent nudge, NEVER overwrites replies with fake errors, and never false-positives on capability questions', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();

      expect(detectUnverifiedWriteClaim('好，300ml 已经记上了，今天这杯算是稳稳落袋。')).toBe(true);
      expect(detectUnverifiedWriteClaim('已经帮你把「高数错题整理」标成已完成。')).toBe(true);
      expect(detectUnverifiedWriteClaim('还没标成已完成，请再确认一次。')).toBe(false);
      expect(detectUnverifiedWriteClaim('还没有帮你记上，请告诉我具体毫升数。')).toBe(false);
      expect(detectUnverifiedWriteClaim('要不要顺手帮你记下来？')).toBe(false);
      expect(detectUnverifiedWriteClaim('可以呀！你把昨天想记的内容发给我，我帮你记上。')).toBe(false);
      expect(hasExplicitWriteRequest('对了，这杯正好是 300ml，你顺手帮我记一下今天喝水吧。')).toBe(true);
      expect(hasExplicitWriteRequest('帮我直接把刚才那条标成已完成吧。')).toBe(true);
      // 生产真故障回归（Incident 1）：能力询问句绝不能误判为显式写请求；但混合补价+顺便提问的复合句仍保留补录检测
      expect(hasExplicitWriteRequest('能帮我记一下昨天的日记吗？')).toBe(false);
      expect(hasExplicitWriteRequest('你可以帮我建任务吗？')).toBe(false);
      expect(hasExplicitWriteRequest('能帮我改一下日程吗')).toBe(false);
      expect(hasExplicitWriteRequest('哦对了花了 22 块，顺便问下你能帮我管课表不？')).toBe(true);

      const waterTool: AgentRegisteredTool = {
        definition: {
          name: 'water.setAmount',
          description: '记录饮水',
          parameters: { type: 'object', properties: { amount: { type: 'number' } }, required: ['amount'] },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => ({
          kind: 'ok',
          summary: `已记录饮水 ${String(args.amount)}ml`,
          mutatedCollections: ['waterRecords'],
          data: { amount: args.amount },
        }),
      };

      // Case 0: Incident 1 full regression ("你好" -> "能帮我记一下昨天的日记吗？") passes through cleanly in 1 step with ZERO overwrite
      let capabilityCalls = 0;
      const capabilityRegistry = createTestRegistry(async () => {
        capabilityCalls += 1;
        return {
          surface: 'chat-completions',
          message: 'polite-offer',
          text: '可以呀！你想在昨天的日记里写些什么呢？直接发我就行，我马上帮你记上。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const capRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-capability-question-no-false-positive',
          input: '能帮我记一下昨天的日记吗？',
          history: [
            { role: 'user', content: '你好' },
            { role: 'assistant', content: '你好呀，有什么需要帮忙的吗？' },
          ],
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([waterTool]), pendingRunRepo, registry: capabilityRegistry },
      );
      expect(capRes.status).toBe('completed');
      expect(capabilityCalls).toBe(1);
      expect(capRes.replyText).toBe('可以呀！你想在昨天的日记里写些什么呢？直接发我就行，我马上帮你记上。');
      expect(capRes.replyText).not.toContain('系统实际没有完成后台保存操作');
      expect(capRes.diagnostics?.fallbackSummaryReason).toBeNull();

      // Case 1: Model fakes save on step 1, then calls water.setAmount after 1 silent corrective nudge
      let stepCall = 0;
      const retryRegistry = createTestRegistry(async () => {
        stepCall += 1;
        if (stepCall === 1) {
          return {
            surface: 'responses',
            message: 'fake-1',
            text: '好，300ml 已经记上了，今天这杯算是稳稳落袋。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        if (stepCall === 2) {
          return {
            surface: 'responses',
            message: 'real-call',
            text: '',
            toolCalls: [{
              id: 'tc_water_retry',
              name: 'water.setAmount',
              argumentsRaw: '{"amount":300}',
              argumentsParsed: { amount: 300 },
            }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'real-done',
          text: '这回确实已把 300ml 温水记进今天饮水里啦。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const retryRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-fake-save-retry',
          input: '对了，这杯正好是 300ml，你顺手帮我记一下今天喝水吧。',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([waterTool]), pendingRunRepo, registry: retryRegistry },
      );

      expect(retryRes.status).toBe('completed');
      expect(stepCall).toBe(3);
      expect(retryRes.toolTrace.some((t) => t.toolName === 'water.setAmount' && t.status === 'succeeded')).toBe(true);
      expect(retryRes.replyText).toContain('300ml 温水记进今天饮水里');

      // Case 2: Model declines to call tool even after 1 silent nudge -> keep model reply intact, NEVER violently overwrite with fake system error
      let stubbornCalls = 0;
      const stubbornRegistry = createTestRegistry(async () => {
        stubbornCalls += 1;
        if (stubbornCalls === 1) {
          return {
            surface: 'responses',
            message: 'stubborn-fake',
            text: '已经帮你记好啦！',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        return {
          surface: 'responses',
          message: 'honest-after-nudge',
          text: '抱歉，我确认了一下刚才确实没能直接记上，你告诉我具体时间我再帮你录入。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const noOverwriteRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-fake-save-no-violent-overwrite',
          input: '对了，这杯正好是 300ml，你顺手帮我记一下今天喝水吧。',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([waterTool]), pendingRunRepo, registry: stubbornRegistry },
      );

      expect(noOverwriteRes.status).toBe('completed');
      expect(stubbornCalls).toBe(2);
      expect(noOverwriteRes.replyText).toContain('刚才确实没能直接记上');
      expect(noOverwriteRes.replyText).not.toContain('系统实际没有完成后台保存操作');
      expect(noOverwriteRes.diagnostics?.fallbackSummaryReason).toBeNull();

      // Case 3 (AI-02): 0-tool-call fake summary image export claim triggers self-repair nudge
      let exportFakeCalls = 0;
      const exportFakeRegistry = createTestRegistry(async () => {
        exportFakeCalls += 1;
        if (exportFakeCalls === 1) {
          return {
            surface: 'responses',
            message: 'fake-export-claim',
            text: '已为你导出今天总结图，已保存到默认导出目录。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        return {
          surface: 'responses',
          message: 'honest-export-after-nudge',
          text: '抱歉，我刚才尚未真正调用导图功能，现在帮你确认导出目录。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const exportRepairRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-ai02-fake-export-repair',
          input: '帮我导出今天的总结图',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([waterTool]), pendingRunRepo, registry: exportFakeRegistry },
      );
      expect(exportRepairRes.status).toBe('completed');
      expect(exportFakeCalls).toBe(2);
      expect(exportRepairRes.replyText).toContain('尚未真正调用导图功能');

      db.close();
    });

    it('strips leaked provider <ds_safety> tags across both non-streaming and streaming fast_path & agent_loop replies', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();

      expect(
        stripProviderSafetyTags('<ds_safety>[用户未成年]否</ds_safety>\n\n真正的回复正文'),
      ).toBe('真正的回复正文');

      const streamedChunks: string[] = [];
      const leakRegistry = createTestRegistry(async (req) => {
        const chunks = [
          '<ds_saf',
          'ety>[用户未成年]否\n[分类]其他</ds_sa',
          'fety>\n\n<ds_safety>第二段</ds_safety>\n今天先早点歇着吧。',
        ];
        for (const chunk of chunks) {
          req.onDelta?.onTextDelta?.(chunk);
        }
        return {
          surface: 'chat-completions',
          message: 'leaked',
          text: chunks.join(''),
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const res = await runAgentLoop(
        createBaseInput({
          runId: 'run-strip-ds-safety',
          input: '你好呀',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: leakRegistry,
          onStreamDelta: (_id, evt) => {
            if (evt.kind === 'text-delta') {
              streamedChunks.push(evt.payload);
            }
          },
        },
      );

      expect(res.status).toBe('completed');
      expect(res.replyText).toBe('今天先早点歇着吧。');
      expect(streamedChunks.join('')).toBe('今天先早点歇着吧。');
      expect(res.replyText).not.toContain('ds_safety');

      db.close();
    });

    it('polishes not-but phrasing across streaming fast_path and agent_loop while bypassing crisis replies', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();

      // 1. Streaming fast_path
      const fastStreamed: string[] = [];
      const fastText = '外面一直下雨。\n核心思路就一个：不是靠意志力对抗，而是让那个伸手的动作没那么顺。';
      const fastRegistry = createTestRegistry(async (req) => {
        for (let i = 0; i < fastText.length; i += 3) {
          req.onDelta?.onTextDelta?.(fastText.slice(i, i + 3));
        }
        return {
          surface: 'responses',
          message: 'fast-polish',
          text: fastText,
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const fastRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-polish-fast-stream',
          input: '早安',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: fastRegistry,
          onStreamDelta: (_id, evt) => {
            if (evt.kind === 'text-delta') {
              fastStreamed.push(evt.payload);
            }
          },
        },
      );

      expect(fastRes.status).toBe('completed');
      // RC-1 1111 拍板：停用「不是……而是……」语义删改器，完整保留原句语义，仅保持流式与落库一致。
      expect(fastRes.replyText).toBe('外面一直下雨。\n核心思路就一个：不是靠意志力对抗，而是让那个伸手的动作没那么顺。');
      expect(fastStreamed.join('')).toBe(fastRes.replyText);

      // 2. Non-streaming & streaming agent_loop (hasHistory=true routes to agent_loop)
      const loopStreamed: string[] = [];
      const loopText = '真正消耗人的往往不是那一下落差，而是落差之后反复琢磨——这样很累。\n`不是A，而是B` 原样保留。';
      const loopRegistry = createTestRegistry(async (req) => {
        for (let i = 0; i < loopText.length; i += 2) {
          req.onDelta?.onTextDelta?.(loopText.slice(i, i + 2));
        }
        return {
          surface: 'responses',
          message: 'loop-polish',
          text: loopText,
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const loopRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-polish-agent-loop',
          input: '就是有点郁闷',
          history: [{ role: 'user', content: '嗨' }, { role: 'assistant', content: '我在' }],
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: loopRegistry,
          onStreamDelta: (_id, evt) => {
            if (evt.kind === 'text-delta') {
              loopStreamed.push(evt.payload);
            }
          },
        },
      );

      expect(loopRes.status).toBe('completed');
      expect(loopRes.replyText).toBe('真正消耗人的往往不是那一下落差，而是落差之后反复琢磨，这样很累。\n`不是A，而是B` 原样保留。');
      expect(loopStreamed.join('')).toBe(loopRes.replyText);

      // 3. Crisis safety bypass: exact phrasing & em-dash untouched, while leaked API secrets are still redacted
      const crisisStreamed: string[] = [];
      const crisisText = '此刻不是你一个人在扛，而是请立刻联系身边信任的亲友——并拨打 12356。';
      const crisisRegistry = createTestRegistry(async (req) => {
        req.onDelta?.onTextDelta?.(crisisText);
        return {
          surface: 'responses',
          message: 'crisis-bypass',
          text: crisisText,
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const crisisRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-polish-crisis-bypass',
          input: '我不想活了',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: crisisRegistry,
          onStreamDelta: (_id, evt) => {
            if (evt.kind === 'text-delta') {
              crisisStreamed.push(evt.payload);
            }
          },
        },
      );

      expect(crisisRes.status).toBe('completed');
      expect(crisisRes.emotionLevel).toBe('crisis');
      expect(crisisRes.replyText).toBe(crisisText);
      expect(crisisStreamed.join('')).toBe(crisisText);

      // 3b. Crisis mode still redacts leaked API tokens without touching supportive wording
      const crisisSecretText = '你现在并不孤单——请立刻拨打 12356，不要保存 sk-1234567890abcdefghij123456。';
      const crisisSecretRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-crisis-secret-redact',
          input: '我不想活了',
          enableStreaming: false,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: createTestRegistry(async () => ({
            surface: 'responses',
            message: 'crisis-secret',
            text: crisisSecretText,
            toolCalls: [],
            finishReason: 'stop',
          })),
        },
      );
      expect(crisisSecretRes.emotionLevel).toBe('crisis');
      expect(crisisSecretRes.replyText).toContain('12356');
      expect(crisisSecretRes.replyText).toContain('——');
      expect(crisisSecretRes.replyText).not.toContain('sk-1234567890');
      expect(crisisSecretRes.replyText).toContain('「已隐藏密钥片段」');

      db.close();
    });

    it('detects fabricated zero-tool search-miss claims and silently repairs or failsafe-notices (ISS-052)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();

      // 1) 正反匹配验证
      expect(
        detectUnverifiedReadClaim(
          '我翻了笔记库，没有找到「算法导论动态规划」这篇笔记，搜索「算法导论」「动态规划」命中的都是别的内容。',
        ),
      ).toBe(true);
      expect(
        detectUnverifiedReadClaim(
          '我查了一下，你名下没有叫「向日葵光伏电站答辩PPT」这个标题的任务，四月中旬前后也没有任何和光伏电站、答辩相关的待办记录，所以从系统里看不到它完成或未完成的痕迹。',
        ),
      ).toBe(true);
      expect(detectUnverifiedReadClaim('查到了，6月18日那天的日记里，学长推荐的书叫《深度工作》。')).toBe(true);
      expect(detectUnverifiedReadClaim('我查了一下你近一周的饮水记录，整体达标情况还行。')).toBe(true);
      expect(detectUnverifiedReadClaim('我查了「算法导论动态规划」这篇笔记，里面确实有一节叫「状态转移优化口诀」。')).toBe(true);
      expect(
        detectUnverifiedReadClaim(
          '找到那篇笔记了，在「算法导论动态规划笔记」的「状态转移优化」一节里，你当时记的口诀是这么几句：先看单调性。',
        ),
      ).toBe(true);
      expect(detectUnverifiedReadClaim('我可以帮你查一下笔记本里有没有相关记录。')).toBe(false);
      expect(detectUnverifiedReadClaim('我可以帮你查一下，看看有没有相关任务。')).toBe(false);
      expect(detectUnverifiedReadClaim('恒温槽那个数再给你确认一遍：42.5℃，出自「星河课题组实验记录」。')).toBe(false);
      expect(hasFreshLocalStoreLookupQuery('算法导论动态规划笔记里我写的状态转移优化口诀是什么？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('顺便再确认一遍前面查过的恒温槽温度是多少？')).toBe(false);

      const notesSearchTool: AgentRegisteredTool = {
        definition: {
          name: 'notes.search',
          description: '搜索笔记',
          parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
        },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({
          kind: 'ok',
          data: { total: 1, results: [{ relativePath: 'reading/算法导论动态规划笔记.md', excerpt: '先确认无后效性，再压缩滚动数组维度。' }] },
          summary: '命中 1 篇笔记',
        }),
      };

      // 2) Case 1: 首步空手谎称没搜到 -> 静默重跑并真调 notes.search 召回口诀
      let stepCall = 0;
      const repairedRegistry = createTestRegistry(async () => {
        stepCall += 1;
        if (stepCall === 1) {
          return {
            surface: 'responses',
            message: 'fake-miss',
            text: '我翻了笔记库，没有找到「算法导论动态规划」这篇笔记，搜索那几个关键词命中的都是别的。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        if (stepCall === 2) {
          return {
            surface: 'responses',
            message: 'call-notes-search',
            text: '',
            toolCalls: [{ id: 'tc-notes-1', name: 'notes.search', argumentsRaw: JSON.stringify({ query: '动态规划' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'real-answer',
          text: '找到你的笔记了，口诀写的是：先确认无后效性，再压缩滚动数组维度。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const repairedRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-fake-read-repair',
          input: '算法导论动态规划笔记里我写的状态转移优化口诀是什么？',
          history: [{ role: 'user', content: '前面聊过' }, { role: 'assistant', content: '好的' }],
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([notesSearchTool]), pendingRunRepo, registry: repairedRegistry },
      );

      expect(repairedRes.status).toBe('completed');
      expect(stepCall).toBe(3);
      expect(repairedRes.toolTrace.some((t) => t.toolName === 'notes.search' && t.status === 'succeeded')).toBe(true);
      expect(repairedRes.replyText).toContain('先确认无后效性');

      // 3) Case 2: 经 1 次静默重查提醒后模型仍不调工具 -> 保留模型自身答复，不再暴力覆写成假系统错误
      let stubbornReadCalls = 0;
      const stubbornMissRegistry = createTestRegistry(async () => {
        stubbornReadCalls += 1;
        if (stubbornReadCalls === 1) {
          return {
            surface: 'responses',
            message: 'stubborn-fake-miss',
            text: '我查了笔记，没有找到相关文件。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        return {
          surface: 'responses',
          message: 'honest-after-nudge',
          text: '抱歉，我刚才没能顺利检索笔记库，你告诉我笔记标题我再帮你找。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const noReadOverwriteRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-fake-read-no-violent-overwrite',
          input: '帮我翻一下笔记里写的优化口诀是什么？',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([notesSearchTool]), pendingRunRepo, registry: stubbornMissRegistry },
      );
      expect(noReadOverwriteRes.status).toBe('completed');
      expect(stubbornReadCalls).toBe(2);
      expect(noReadOverwriteRes.toolTrace).toHaveLength(0);
      expect(noReadOverwriteRes.replyText).toContain('没能顺利检索笔记库');
      expect(noReadOverwriteRes.replyText).not.toContain('实际没有完成本地资料检索');

      // 4) Case 3: 真调了 notes.search 且确实查无结果 -> 正常放行不误伤
      const emptyNotesTool: AgentRegisteredTool = {
        ...notesSearchTool,
        execute: async () => ({ kind: 'ok', data: { total: 0, results: [] }, summary: '未命中任何笔记' }),
      };
      let realEmptyStep = 0;
      const realEmptyRegistry = createTestRegistry(async () => {
        realEmptyStep += 1;
        if (realEmptyStep === 1) {
          return {
            surface: 'responses',
            message: 'call-search',
            text: '',
            toolCalls: [{ id: 'tc-empty-1', name: 'notes.search', argumentsRaw: JSON.stringify({ query: '不存在词' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'honest-empty',
          text: '我翻了笔记库，确实没有找到相关的笔记记录。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const honestRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-real-empty-read',
          input: '帮我查一下笔记里有没有不存在词？',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([emptyNotesTool]), pendingRunRepo, registry: realEmptyRegistry },
      );
      expect(honestRes.status).toBe('completed');
      expect(realEmptyStep).toBe(2);
      expect(honestRes.replyText).toBe('我翻了笔记库，确实没有找到相关的笔记记录。');

      // 5) Case 4: 多轮强制检索兜底 —— 即使模型使用中性句式不带“查到了/翻了”字样，新查询仍触发静默重查
      let neutralStep = 0;
      const neutralMissRegistry = createTestRegistry(async () => {
        neutralStep += 1;
        if (neutralStep === 1) {
          return {
            surface: 'responses',
            message: 'neutral-hallucination',
            text: '动态规划的核心技巧是状态定义清晰，配合压缩空间即可降维处理。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        if (neutralStep === 2) {
          return {
            surface: 'responses',
            message: 'call-notes-search',
            text: '',
            toolCalls: [{ id: 'tc-notes-neutral', name: 'notes.search', argumentsRaw: JSON.stringify({ query: '动态规划' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'responses',
          message: 'real-after-mandatory',
          text: '笔记原文口诀写的是：先确认无后效性，再压缩滚动数组维度。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const neutralRepairedRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-mandatory-multiturn-read',
          input: '算法导论动态规划笔记里我写的状态转移优化口诀是什么？',
          history: [{ role: 'user', content: '前面聊过' }, { role: 'assistant', content: '好' }],
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([notesSearchTool]), pendingRunRepo, registry: neutralMissRegistry },
      );
      expect(neutralRepairedRes.status).toBe('completed');
      expect(neutralStep).toBe(3);
      expect(neutralRepairedRes.toolTrace.some((t) => t.toolName === 'notes.search' && t.status === 'succeeded')).toBe(true);
      expect(neutralRepairedRes.replyText).toContain('先确认无后效性');

      db.close();
    });

    it('surfaces clear rate-limit error message for HTTP 429 RPM limit exceeded (ISS-055)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const rateLimitRegistry = createTestRegistry(async () => {
        throw new ProviderValidationHttpError(429, 'RPM limit exceeded', 'chat-completions');
      });

      const res = await runAgentLoop(
        createBaseInput({
          runId: 'run-rate-limit-429',
          input: '帮我查今天任务',
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([LIST_TASKS_TOOL]), pendingRunRepo, registry: rateLimitRegistry },
      );

      expect(res.status).toBe('error');
      expect(res.error?.code).toBe('rate-limit');
      expect(res.error?.statusCode).toBe(429);
      expect(res.error?.message).toContain('请求频率限制');

      db.close();
    });

    it('preserves webSearchEnabled=false across HITL pause and resume checkpoint (L-5)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const webSearchTool: AgentRegisteredTool = {
        definition: {
          name: 'web.search',
          description: '联网搜索公开网页',
          parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({ kind: 'ok', summary: 'searched', data: { hits: [] } }),
      };
      const tierBTool: AgentRegisteredTool = {
        definition: {
          name: 'task.soft_delete',
          description: '软删除任务',
          parameters: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (_args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'tc-del';
          if (ctx.approvedToolCallIds?.has(callId)) {
            return { kind: 'ok', summary: 'deleted', mutatedCollections: ['tasks'], data: { deleted: true } };
          }
          return {
            kind: 'needs_approval',
            draft: {
              toolCallId: callId,
              toolName: 'task.soft_delete',
              riskTier: 'tier_b',
              label: '删除任务',
              summary: '删除任务 t-1',
              args: { taskId: 't-1' },
              expectedVersions: [],
              idempotencyKey: 'idem-l5',
            },
          };
        },
      };

      const seenTools: string[][] = [];
      let callCount = 0;
      const registry = createTestRegistry(async (req) => {
        callCount += 1;
        seenTools.push((req.tools ?? []).map((t) => t.name));
        if (callCount === 1) {
          return {
            surface: 'chat-completions',
            message: 'pause-step',
            text: '',
            toolCalls: [{ id: 'tc-l5', name: 'task.soft_delete', argumentsRaw: JSON.stringify({ taskId: 't-1' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done-step',
          text: '已删除任务 t-1。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const toolBus = createMockToolBus([webSearchTool, tierBTool]);
      const paused = await runAgentLoop(
        createBaseInput({
          runId: 'run-l5-web-search',
          input: '删掉任务 t-1',
          webSearchEnabled: false,
          nowIso: '2026-12-11T10:00:00.000Z',
        }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      expect(paused.status).toBe('awaiting_approval');
      expect(seenTools[0]).not.toContain('web.search');

      const resumed = await resumeAgentLoop(
        {
          runId: 'run-l5-web-search',
          approvedToolCallIds: ['tc-l5'],
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T10:01:00.000Z',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );
      expect(resumed.status, JSON.stringify(resumed.error)).toBe('completed');
      expect(seenTools[1]).not.toContain('web.search');

      db.close();
    });

    it('escalates short prompts to agent_loop when explicitSkill is provided, while keeping crisis guardrail on fast_path', async () => {
      const seenTools: Array<number | undefined> = [];
      const registry = createTestRegistry(async (req) => {
        seenTools.push(req.tools?.length);
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '已收到。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);

      const explicitResult = await runAgentLoop(
        createBaseInput({
          runId: 'run-explicit-escalate',
          input: '定积分换元法怎么选？',
          explicitSkill: 'planning-and-study',
        }),
        { apiKey: 'sk-ok', toolBus, registry },
      );
      expect(explicitResult.ok).toBe(true);
      expect(explicitResult.route).toBe('agent_loop');
      expect(seenTools[0]).toBeGreaterThan(0);

      const crisisResult = await runAgentLoop(
        createBaseInput({
          runId: 'run-explicit-crisis',
          input: '我不想活了',
          explicitSkill: 'planning-and-study',
        }),
        { apiKey: 'sk-ok', toolBus, registry },
      );
      expect(crisisResult.ok).toBe(true);
      expect(crisisResult.emotionLevel).toBe('crisis');
      expect(crisisResult.route).toBe('fast_path');
      expect(seenTools[1]).toBeUndefined();
    });

    it('escalates real OpenAI-compatible fast_path double-pipe DSML tool attempts into agent_loop and keeps crisis isolated (ISS-057)', async () => {
      const capturedBodies: Array<Record<string, unknown>> = [];
      let callCount = 0;

      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedBodies.push(JSON.parse(String(init?.body)));
        callCount += 1;

        if (callCount === 1) {
          // fast_path 请求：模型输出思考 + 纯双竖线 DSML 工具调用（无可见正文）
          const sse = [
            'data: {"choices":[{"delta":{"reasoning_content":"尝试加载技能"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"<｜｜DSML｜｜ calls>\\n<｜｜DSML｜｜ invoke name=\\"skills.load\\">\\n<｜｜DSML｜｜ parameter name=\\"name\\" string=\\"true\\">task-and-energy-planning</｜｜DSML｜｜ parameter>\\n</｜｜DSML｜｜ invoke>\\n</｜｜DSML｜｜ calls>"}}]}\n\n',
            'data: [DONE]\n\n',
          ].join('');
          return new Response(sse, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }

        if (callCount === 2) {
          // 升级进入 agent_loop 后的第 1 步：带 tools，正常发起工具调用
          const sse = [
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_escalated_1","type":"function","function":{"name":"list_tasks","arguments":"{\\"date\\":\\"2026-12-21\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
            'data: [DONE]\n\n',
          ].join('');
          return new Response(sse, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }

        // 升级进入 agent_loop 后的第 2 步：输出完整中文答复
        const sse = [
          'data: {"choices":[{"delta":{"content":"已经切到完整通道帮你查完了当前安排。"}}]}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        return new Response(sse, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      });

      const realProvider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
      const realRegistry: AIProviderRegistry = { get: () => realProvider };
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const streamEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];

      const result = await runAgentLoop(
        createBaseInput({
          runId: 'run-real-fastpath-escalate',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          input: '你好',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ds',
          toolBus,
          registry: realRegistry,
          systemPrompt: 'STATIC_PREFIX_PROMPT',
          onStreamDelta: (_runId, event) => streamEvents.push(event),
        },
      );

      expect(result.ok).toBe(true);
      expect(result.route).toBe('agent_loop');
      expect(result.replyText).toBe('已经切到完整通道帮你查完了当前安排。');
      expect(result.replyText).not.toContain('我刚刚没有整理出完整回复');
      expect(result.toolTrace).toHaveLength(1);
      expect(result.toolTrace[0]).toMatchObject({ toolName: 'list_tasks', status: 'succeeded' });
      expect(capturedBodies).toHaveLength(3);
      // Request 1 是 fast_path：静态 systemPrompt 保持字节不变、无 tools、用户尾部含快通道提醒
      expect(capturedBodies[0].tools).toBeUndefined();
      const req1Messages = capturedBodies[0].messages as Array<{ role: string; content: string }>;
      expect(req1Messages[0].content).toBe('STATIC_PREFIX_PROMPT');
      expect(req1Messages[req1Messages.length - 1].content).toContain('[当前通道说明]');
      // Request 2 已真正升级到 agent_loop：携带真实 tools，且不再携带无工具快通道提醒
      expect(Array.isArray(capturedBodies[1].tools)).toBe(true);
      expect((capturedBodies[1].tools as unknown[]).length).toBeGreaterThan(0);
      const req2Messages = capturedBodies[1].messages as Array<{ role: string; content: string }>;
      expect(req2Messages[0].content).toBe('STATIC_PREFIX_PROMPT');
      expect(req2Messages[req2Messages.length - 1].content).not.toContain('[当前通道说明]');
      // 流式事件零 DSML 泄露，且在升级前发出 reset 清理失败的快通道思考
      const allStreamedText = streamEvents
        .filter((e) => e.kind === 'text-delta')
        .map((e) => e.payload)
        .join('');
      expect(allStreamedText).not.toContain('DSML');
      expect(allStreamedText).toContain('已经切到完整通道帮你查完了当前安排');
      expect(streamEvents.some((e) => e.kind === 'reset')).toBe(true);

      // 危机场景下即便模型输出 DSML 工具调用，也绝不允许升级到带工具的 agent_loop
      const crisisFetch = vi.fn(async () => new Response(
        [
          'data: {"choices":[{"delta":{"content":"<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name=\\"tasks.list\\"></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>"}}]}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ));
      const crisisProvider = createOpenAICompatibleProvider({ fetchImpl: crisisFetch as typeof fetch });
      const crisisResult = await runAgentLoop(
        createBaseInput({
          runId: 'run-real-crisis-no-escalate',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          input: '我不想活了',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ds',
          toolBus,
          registry: { get: () => crisisProvider },
          systemPrompt: 'STATIC_PREFIX_PROMPT',
        },
      );
      expect(crisisFetch).toHaveBeenCalledTimes(1);
      expect(crisisResult.route).toBe('fast_path');
      expect(crisisResult.emotionLevel).toBe('crisis');
      expect(crisisResult.toolTrace).toEqual([]);
    });

    it('recovers automatically when thinking exhausts max_tokens (finishReason=length, empty text) in both agent_loop and fast_path, and reports truthful truncation notice if retry also truncates (ISS-058)', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const captured: AgentStepRequest[] = [];
      let callIdx = 0;

      const registry = createTestRegistry(async (req) => {
        captured.push(req);
        callIdx += 1;
        if (callIdx === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            reasoning: '先查一下任务。',
            toolCalls: [{ id: 'tc-len-1', name: 'list_tasks', argumentsRaw: '{"date":"2026-12-21"}' }],
            finishReason: 'tool_calls',
          };
        }
        if (callIdx === 2) {
          // 模拟长思考耗尽 max_tokens 导致正文为空、finishReason = 'length'
          req.onDelta?.onReasoningDelta?.('很长很长的思考过程被截断在半句...');
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            reasoning: '很长很长的思考过程被截断在半句...',
            toolCalls: [],
            finishReason: 'length',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '已根据你的三门考试时间整理好分阶段复习方案。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const streamEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      const recovered = await runAgentLoop(
        createBaseInput({
          runId: 'run-length-recover',
          input: '帮我查今天任务并排三门考试复习',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          systemPrompt: 'STATIC_PREFIX_PROMPT',
          onStreamDelta: (_runId, ev) => streamEvents.push(ev),
        },
      );

      expect(recovered.ok).toBe(true);
      expect(recovered.replyText).toBe('已根据你的三门考试时间整理好分阶段复习方案。');
      expect(recovered.replyText).not.toContain('已到达本轮执行上限');
      expect(captured).toHaveLength(3);
      // 静态 systemPrompt 全程字节不变（守住 RL08）
      expect(new Set(captured.map((r) => r.systemPrompt)).size).toBe(1);
      // 重试步保留工具前缀（保活 KV Cache）并以 toolChoice: 'none' 停调、传入更大上限并提示压缩思考直出答复
      expect(captured[2].tools?.map((t) => t.name)).toEqual(['list_tasks']);
      expect(captured[2].toolChoice).toBe('none');
      expect(captured[2].maxTokens).toBeGreaterThanOrEqual(8192);
      const retryTail = captured[2].messages[captured[2].messages.length - 1];
      expect(retryTail.content).toContain('压缩内部思考');
      expect(streamEvents.some((e) => e.kind === 'reset')).toBe(true);

      // 若重试依然因 length 截断为空正文，不得谎报“已到达本轮执行上限”
      const alwaysLengthRegistry = createTestRegistry(async (req) => {
        if (req.messages.length === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-len-2', name: 'list_tasks', argumentsRaw: '{"date":"2026-12-21"}' }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '',
          reasoning: '仍在思考中...',
          toolCalls: [],
          finishReason: 'length',
        };
      });
      const stillTruncated = await runAgentLoop(
        createBaseInput({ runId: 'run-length-double-trunc', input: '帮我查今天任务' }),
        { apiKey: 'sk-ok', toolBus, registry: alwaysLengthRegistry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );
      expect(stillTruncated.ok).toBe(true);
      expect(stillTruncated.replyText).not.toContain('已到达本轮执行上限');
      expect(stillTruncated.replyText).toContain('输出长度上限');

      // fast_path 遇到 length 截断空正文同样自动重试 1 次且不挂任何工具
      const fastCaptured: AgentStepRequest[] = [];
      let fastIdx = 0;
      const fastLengthRegistry = createTestRegistry(async (req) => {
        fastCaptured.push(req);
        fastIdx += 1;
        if (fastIdx === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            reasoning: '想太多被截断...',
            toolCalls: [],
            finishReason: 'length',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '我在，有什么想聊的随时说。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const fastRecovered = await runAgentLoop(
        createBaseInput({ runId: 'run-fast-length-recover', input: '你好' }),
        { apiKey: 'sk-ok', toolBus, registry: fastLengthRegistry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );
      expect(fastRecovered.ok).toBe(true);
      expect(fastRecovered.route).toBe('fast_path');
      expect(fastRecovered.replyText).toBe('我在，有什么想聊的随时说。');
      expect(fastCaptured).toHaveLength(2);
      expect(fastCaptured[1].tools).toBeUndefined();
      expect(fastCaptured[1].maxTokens).toBeGreaterThanOrEqual(8192);
    });

    it('does not misclassify multi-turn advisory questions like "有没有必要设任务" as mandatory record lookups and never overwrites honest soft-landing advice (ISS-059)', async () => {
      // 1. 意见/建议类问句不应被误判为强制查库
      expect(hasFreshLocalStoreLookupQuery('你觉得有没有必要给这段时间设一些任务或者进度性任务')).toBe(false);
      expect(hasFreshLocalStoreLookupQuery('要不要给这三门课建几个复习待办？')).toBe(false);
      expect(hasFreshLocalStoreLookupQuery('你认为每天设一个专注打卡任务有没有用？')).toBe(false);

      // 2. 真实记录查询依然准确命中
      expect(hasFreshLocalStoreLookupQuery('今天有没有到期的高数任务？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我笔记里有没有写过分布式系统的重点？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('昨天有没有睡眠数据？')).toBe(true);

      // 3. 多轮追问规划意见时，即使前面有工具受阻触发收口，也不应把模型诚实给出的建议清空覆盖成“未完成本地资料检索”
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const honestAdvice = '有必要设少量进度型节点任务，不建议设每天打卡型任务。可以围绕分布式系统和软件工程2各设 2～3 个阶段节点。';
      const registry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: honestAdvice,
        toolCalls: [],
        finishReason: 'stop',
      }));

      const res = await runAgentLoop(
        createBaseInput({
          runId: 'run-advisory-no-overwrite',
          input: '你觉得有没有必要给这段时间设一些任务或者进度性任务',
          history: [
            { role: 'user', content: '1月7号是软件工程2，1月12号是习概，1月18号是分布式系统。' },
            { role: 'assistant', content: '已为你规划好三段式复习节奏。' },
          ],
        }),
        { apiKey: 'sk-ok', toolBus, registry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );

      expect(res.ok).toBe(true);
      expect(res.replyText).toBe(honestAdvice);
      expect(res.replyText).not.toContain('暂时无法确认你的笔记或记录里是否有这条内容');
    });

    it('emits AgentRunResult.diagnostics for XML fallback, salvaged markup calls, length retries, fallback reasons, and clean runs (Wave 1)', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);

      // 1. Clean native multi-step run -> zero degradation counters, null fallbackSummaryReason
      let cleanCall = 0;
      const cleanRegistry = createTestRegistry(async () => {
        cleanCall += 1;
        if (cleanCall === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-diag-1', name: 'list_tasks', argumentsRaw: '{"date":"2026-12-21"}' }],
            finishReason: 'tool_calls',
            usedXmlFallback: false,
            salvagedFromTextMarkup: false,
          };
        }
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '今天有 1 项待办任务。',
          toolCalls: [],
          finishReason: 'stop',
          usedXmlFallback: false,
          salvagedFromTextMarkup: false,
        };
      });
      const cleanRes = await runAgentLoop(
        createBaseInput({ runId: 'run-diag-clean', input: '帮我查今天的任务' }),
        { apiKey: 'sk-ok', toolBus, registry: cleanRegistry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );
      expect(cleanRes.diagnostics).toEqual({
        xmlFallbackSteps: 0,
        salvagedTextToolCallSteps: 0,
        lengthTruncatedRetries: 0,
        fallbackSummaryReason: null,
        lastFinishReason: 'stop',
      });

      // 2. Degraded run with 1 XML fallback step + 1 salvaged text markup step + 1 length truncation retry -> fallback summary
      let degCall = 0;
      const degradedRegistry = createTestRegistry(async () => {
        degCall += 1;
        if (degCall === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-deg-1', name: 'list_tasks', argumentsRaw: '{"date":"2026-12-21"}' }],
            finishReason: 'tool_calls',
            usedXmlFallback: true,
          };
        }
        if (degCall === 2) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-deg-2', name: 'list_tasks', argumentsRaw: '{"date":"2026-12-22"}' }],
            finishReason: 'tool_calls',
            usedXmlFallback: false,
            salvagedFromTextMarkup: true,
          };
        }
        return {
          surface: 'chat-completions',
          message: 'ok',
          text: '',
          toolCalls: [],
          finishReason: 'length',
          usedXmlFallback: false,
          salvagedFromTextMarkup: false,
        };
      });
      const degRes = await runAgentLoop(
        createBaseInput({ runId: 'run-diag-degraded', input: '帮我查今天和明天的任务' }),
        { apiKey: 'sk-ok', toolBus, registry: degradedRegistry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );
      expect(degRes.diagnostics).toEqual({
        xmlFallbackSteps: 1,
        salvagedTextToolCallSteps: 1,
        lengthTruncatedRetries: 1,
        fallbackSummaryReason: 'length_truncated',
        lastFinishReason: 'length',
      });

      // 3. Fast path run also reports diagnostics accurately
      const fastRegistry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'ok',
        text: '你好呀！',
        toolCalls: [],
        finishReason: 'stop',
      }));
      const fastRes = await runAgentLoop(
        createBaseInput({ runId: 'run-diag-fast', input: '你好' }),
        { apiKey: 'sk-ok', toolBus, registry: fastRegistry, systemPrompt: 'STATIC_PREFIX_PROMPT' },
      );
      expect(fastRes.route).toBe('fast_path');
      expect(fastRes.diagnostics).toEqual({
        xmlFallbackSteps: 0,
        salvagedTextToolCallSteps: 0,
        lengthTruncatedRetries: 0,
        fallbackSummaryReason: null,
        lastFinishReason: 'stop',
      });
    });

    it('enforces RC-1/RC-2/RC-3/RC-5/RC-6 hub guarantees: write/read guard non-conflict, stream replace sync, no late reasoning replay, target-swap OCC guard, and dayStartHour passthrough', async () => {
      // 1. RC-1: 查询含裸词「保存的/创建的/记录的/最近记录中」不触发写请求且不关闭防假读
      expect(hasExplicitWriteRequest('帮我查一下我保存的笔记里写了什么')).toBe(false);
      expect(hasExplicitWriteRequest('我之前创建的那个任务叫什么名字？')).toBe(false);
      expect(hasExplicitWriteRequest('我昨天记录的喝水有多少毫升？')).toBe(false);
      expect(hasExplicitWriteRequest('结合最近记录中的任务，帮我盘点一下')).toBe(false);
      expect(hasFreshLocalStoreLookupQuery('帮我查一下我保存的笔记里写了什么')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我之前创建的那个任务叫什么名字？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我昨天记录的喝水有多少毫升？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我今天一共喝了多少水？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我昨晚几点睡的？')).toBe(true);
      expect(hasFreshLocalStoreLookupQuery('我刚才记的水是多少毫升？')).toBe(true);

      // 真写请求不漏判，真虚报不漏拦，历史状态与条件句不误拦
      expect(hasExplicitWriteRequest('把「冲刺高数真题集」优先级再改回第一象限吧！')).toBe(true);
      expect(hasExplicitWriteRequest('再加一个 2027-01-05 的「数据结构期末考试」倒计时。')).toBe(true);
      expect(hasExplicitWriteRequest('帮我安排一个明天上午 10:00 到 11:30 的「刷二叉树专项题」待办。')).toBe(true);
      expect(detectUnverifiedWriteClaim('优先级已经改回第一象限了。')).toBe(true);
      expect(detectUnverifiedWriteClaim('如果你想要我帮你记上，请告诉我具体毫升数。')).toBe(false);
      expect(detectUnverifiedWriteClaim('历史任务状态：已建好（昨天的任务已打卡）。')).toBe(false);
      expect(detectUnverifiedReadClaim('根据你的本地记录，你昨天喝了 1800ml。')).toBe(true);

      // 2. RC-3: 多步工具循环中不在 text-delta 后倒序重放前一步 reasoning-delta，且透传 dayStartHour/startOfWeek
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const capturedEvents: Array<{ kind: string; payload: string; stepIndex?: number }> = [];
      let capturedFirstUserPrompt = '';
      let multiStepCalls = 0;
      const multiStepRegistry = createTestRegistry(async (req) => {
        multiStepCalls += 1;
        if (multiStepCalls === 1) {
          const userMsg = req.messages.find((m) => m.role === 'user');
          capturedFirstUserPrompt = typeof userMsg?.content === 'string' ? userMsg.content : '';
          req.onDelta?.onReasoningDelta?.('第0步思考');
          return {
            surface: 'chat-completions',
            message: 'step0',
            text: '',
            reasoning: '第0步思考',
            toolCalls: [{ id: 'c-list', name: 'records.query', argumentsRaw: '{}', argumentsParsed: {} }],
            finishReason: 'tool_calls',
          };
        }
        req.onDelta?.onTextDelta?.('今天任务都整理好了。');
        return {
          surface: 'chat-completions',
          message: 'step1',
          text: '今天任务都整理好了。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const multiRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-rc3-reasoning-order',
          input: '帮我查一下今天有哪些任务',
          nowIso: '2026-12-22T02:30:00+08:00',
          dayStartHour: 4,
          startOfWeek: 0,
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL]),
          pendingRunRepo,
          registry: multiStepRegistry,
          onStreamDelta: (_id, evt) => {
            capturedEvents.push(evt);
          },
        },
      );

      expect(multiRes.status).toBe('completed');
      expect(capturedFirstUserPrompt).toContain('2026-12-21');
      expect(capturedFirstUserPrompt).toContain('04:00');
      expect(capturedFirstUserPrompt).toContain('周日');
      const firstTextIdx = capturedEvents.findIndex((e) => e.kind === 'text-delta');
      const reasoningIndices = capturedEvents
        .map((e, idx) => (e.kind === 'reasoning-delta' ? idx : -1))
        .filter((idx) => idx >= 0);
      expect(reasoningIndices).toEqual([0]);
      expect(firstTextIdx).toBeGreaterThan(reasoningIndices[0]!);

      // 3. 核验单次静默重跑时发射 reset 清理误流文本，且不会暴力覆盖最终回复，流式与落库严格一致
      const deleteTaskTierBTool: AgentRegisteredTool = {
        definition: {
          name: 'task.softDelete',
          description: '软删除任务（Tier B 审批）',
          parameters: {
            type: 'object',
            properties: { taskId: { type: 'string' } },
            required: ['taskId'],
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'call-del-1';
          if (ctx.approvedToolCallIds?.has(callId)) {
            return { kind: 'ok', summary: `已删除任务 ${String(args.taskId)}`, data: { deleted: true } };
          }
          return {
            kind: 'needs_approval',
            draft: {
              toolCallId: callId,
              toolName: 'task.softDelete',
              riskTier: 'tier_b',
              args,
              summary: `删除任务 ${String(args.taskId)}`,
              expectedVersions: [{ collection: 'tasks', entityId: String(args.taskId), expectedUpdatedAt: '2026-12-22T01:00:00.000Z' }],
              idempotencyKey: `del:${String(args.taskId)}`,
            },
          };
        },
      };
      const nudgeStreamEvents: Array<{ kind: string; payload: string }> = [];
      let nudgeStep = 0;
      const fakeWriteRegistry = createTestRegistry(async (req) => {
        nudgeStep += 1;
        const text = nudgeStep === 1
          ? '优先级已经改回第一象限了。'
          : '抱歉，目前没找到可修改的目标，你把任务全名发我我来帮你改。';
        req.onDelta?.onTextDelta?.(text);
        return {
          surface: 'chat-completions',
          message: `nudge-${nudgeStep}`,
          text,
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const fakeWriteRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-rc3-nudge-stream-sync',
          input: '把「高数真题」优先级改回第一象限',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([LIST_TASKS_TOOL, deleteTaskTierBTool]),
          pendingRunRepo,
          registry: fakeWriteRegistry,
          onStreamDelta: (_id, evt) => {
            nudgeStreamEvents.push(evt);
          },
        },
      );
      expect(fakeWriteRes.diagnostics?.fallbackSummaryReason).toBeNull();
      expect(nudgeStep).toBe(2);
      let renderedText = '';
      for (const evt of nudgeStreamEvents) {
        if (evt.kind === 'reset') renderedText = '';
        else if (evt.kind === 'text-delta') renderedText += evt.payload;
        else if (evt.kind === 'replace-final-reply') renderedText = evt.payload;
      }
      expect(renderedText).toBe(fakeWriteRes.replyText);

      // 3b. 核验明确完成声称（已设好/已经记到/已经安排好）与礼貌提议/否定句的精确边界
      expect(detectUnverifiedWriteClaim('倒计时已经设好了：「数据结构期末考试」定在 2027 年 1 月 5 日。')).toBe(true);
      expect(detectUnverifiedWriteClaim('明天上午 10:00 到 11:30 的待办「刷二叉树专项题」已经记到日程里了。')).toBe(true);
      expect(detectUnverifiedWriteClaim('明天上午的复习已经安排好了。')).toBe(true);
      expect(detectUnverifiedWriteClaim('倒计时还没设好，等我确认日期后再帮你设好。')).toBe(false);
      expect(detectUnverifiedWriteClaim('需要我帮你设好这个倒计时吗？')).toBe(false);
      expect(detectUnverifiedWriteClaim('等你把时间安排好了告诉我一声就行。')).toBe(false);

      // 3c. 系统提示词瘦身与防膨胀守卫
      expect(DEFAULT_AGENT_SYSTEM_PROMPT.length).toBeLessThanOrEqual(2000);
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toMatch(/部分成功|部分失败/);
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('不可撤销');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('requireConfirmation: true');
      expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('tools.load_extra');

      // 4. RC-5 WC-01: resumeAgentLoop 禁止 modifiedArgsByToolCallId 换靶修改 taskId，且不消耗原待审批卡片
      const pauseRegistry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'pause-delete',
        text: '',
        toolCalls: [
          {
            id: 'call-del-1',
            name: 'task.softDelete',
            argumentsRaw: '{"taskId":"t1"}',
            argumentsParsed: { taskId: 't1' },
          },
        ],
        finishReason: 'tool_calls',
      }));
      const fixedResumeNow = () => '2026-12-11T09:35:00+08:00';
      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-rc5-target-swap', input: '把任务 t1 删掉' }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([deleteTaskTierBTool]),
          pendingRunRepo,
          registry: pauseRegistry,
          now: fixedResumeNow,
        },
      );
      expect(paused.status).toBe('awaiting_approval');

      const swappedRes = await resumeAgentLoop(
        {
          runId: 'run-rc5-target-swap',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          modifiedArgsByToolCallId: { 'call-del-1': { taskId: 't2' } },
        },
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([deleteTaskTierBTool]),
          pendingRunRepo,
          registry: pauseRegistry,
          now: fixedResumeNow,
        },
      );
      expect(swappedRes.ok).toBe(false);
      expect(swappedRes.error?.code).toBe('invalid_modified_args');
      // 待审批卡片未被破坏，仍保持 awaiting_approval
      expect(pendingRunRepo.getPendingRun('run-rc5-target-swap')?.status).toBe('awaiting_approval');

      db.close();
    });

    it('surfaces userModifiedInApprovalCard inside the resumed tool result message so same-turn reply reflects user edits', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const fixedResumeNow = () => '2026-12-11T09:35:00+08:00';
      const seenMessagesOnResume: Array<Array<{ role: string; content?: string }>> = [];
      let callCount = 0;

      const noteCreateTool: AgentRegisteredTool = {
        definition: {
          name: 'notes.create_note',
          description: '创建笔记',
          parameters: {
            type: 'object',
            required: ['relativePath', 'content'],
            properties: {
              relativePath: { type: 'string' },
              content: { type: 'string' },
            },
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        validateArgs: (args) => ({ ok: true, normalized: args }),
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'call-note-edit';
          if (!ctx.approvedToolCallIds?.has(callId)) {
            return {
              kind: 'needs_approval',
              draft: {
                toolCallId: ctx.currentToolCallId ?? 'call-note-edit',
                toolName: 'notes.create_note',
                riskTier: 'tier_b',
                label: '创建笔记',
                summary: `新建「${String(args.relativePath)}」`,
                args,
                expectedVersions: [],
              },
            };
          }
          return {
            kind: 'ok',
            summary: `已新建「${String(args.relativePath)}」（${String(args.content).length} 字）`,
          };
        },
      };

      const registry = createTestRegistry(async (req) => {
        callCount += 1;
        if (callCount === 1) {
          return {
            ok: true,
            text: '',
            toolCalls: [
              {
                id: 'call-note-edit',
                name: 'notes.create_note',
                argumentsRaw: JSON.stringify({ relativePath: 'study/plan.md', content: '原始内容' }),
                arguments: { relativePath: 'study/plan.md', content: '原始内容' },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        seenMessagesOnResume.push(
          req.messages.map((m) => ({
            role: m.role,
            content: 'content' in m ? m.content : undefined,
          })),
        );
        return {
          ok: true,
          text: '笔记已按你卡片里亲手补充后的内容保存完成。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const paused = await runAgentLoop(
        {
          runId: 'run-card-edit-awareness',
          sessionId: 'sess-card-edit-awareness',
          assistantMessageId: 'msg-card-edit-awareness',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          input: '新建一篇笔记 study/plan.md，写原始内容',
        },
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([noteCreateTool]),
          pendingRunRepo,
          registry,
          now: fixedResumeNow,
        },
      );
      expect(paused.status).toBe('awaiting_approval');

      const resumed = await resumeAgentLoop(
        {
          runId: 'run-card-edit-awareness',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          approvedToolCallIds: ['call-note-edit'],
          modifiedArgsByToolCallId: {
            'call-note-edit': { content: '原始内容\n卡片亲手补充：必考贝叶斯公式' },
          },
        },
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([noteCreateTool]),
          pendingRunRepo,
          registry,
          now: fixedResumeNow,
        },
      );

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(seenMessagesOnResume.length).toBeGreaterThanOrEqual(1);
      const toolMsg = seenMessagesOnResume[0].find((m) => m.role === 'tool');
      expect(toolMsg?.content).toContain('userModifiedInApprovalCard');
      expect(toolMsg?.content).toContain('必考贝叶斯公式');
      expect(toolMsg?.content).toContain('noteForReply');

      db.close();
    });

    it('splits bundled mixed-risk settings.update_public call so safe setting applies immediately while allowWellnessWrites pauses alone (reject & approve paths)', async () => {
      const runScenario = async (decision: 'reject' | 'approve') => {
        const db = new Database(':memory:');
        ensureSchema(db);
        const pendingRunRepo = createAgentPendingRunRepository(db);
        const fixedNow = () => '2026-12-22T14:00:00.000Z';

        const appliedState = {
          colorModePref: 'light',
          allowWellnessWrites: true,
        };
        const seenResumeMessages: Array<AgentMessage[]> = [];

        const settingsTool: AgentRegisteredTool = {
          definition: {
            name: 'settings.update_public',
            description: '更新非敏感公开应用设置',
            parameters: { type: 'object', properties: { patch: { type: 'object' } } },
          },
          readOnly: false,
          riskTier: 'tier_a',
          execute: async (args, ctx) => {
            const patch = (args.patch ?? {}) as Record<string, Record<string, unknown>>;
            const hasWellness = patch.ai?.allowWellnessWrites !== undefined;
            if (hasWellness && !ctx.approvedToolCallIds?.has(ctx.currentToolCallId ?? '')) {
              return {
                kind: 'needs_approval',
                draft: {
                  toolCallId: ctx.currentToolCallId ?? 'call-perm',
                  toolName: 'settings.update_public',
                  riskTier: 'tier_b',
                  label: '更改健康数据写入权限',
                  summary: '关闭「允许助手自动记录睡眠、饮食、饮水等健康数据」权限',
                  args,
                  expectedVersions: [],
                },
              };
            }
            if (typeof patch.interface?.colorModePref === 'string') {
              appliedState.colorModePref = patch.interface.colorModePref;
              return {
                kind: 'ok',
                summary: '已更新公开应用设置（界面外观）',
                undoToken: JSON.stringify({ kind: 'patch-restore', domain: 'settings' }),
              };
            }
            if (typeof patch.ai?.allowWellnessWrites === 'boolean') {
              appliedState.allowWellnessWrites = patch.ai.allowWellnessWrites;
              return {
                kind: 'ok',
                summary: '已关闭「允许助手自动记录睡眠、饮食、饮水等健康数据」权限',
                undoToken: JSON.stringify({ kind: 'patch-restore', domain: 'settings' }),
              };
            }
            return { kind: 'ok', summary: '已更新设置' };
          },
        };

        let llmCalls = 0;
        const registry = createTestRegistry(async (req) => {
          llmCalls += 1;
          if (llmCalls === 1) {
            return {
              surface: 'chat-completions',
              message: 'ok',
              text: '',
              toolCalls: [
                {
                  id: 'call-mixed-settings',
                  name: 'settings.update_public',
                  argumentsRaw: JSON.stringify({
                    patch: {
                      interface: { colorModePref: 'dark' },
                      ai: { allowWellnessWrites: false },
                    },
                  }),
                  argumentsParsed: {
                    patch: {
                      interface: { colorModePref: 'dark' },
                      ai: { allowWellnessWrites: false },
                    },
                  },
                },
              ],
              finishReason: 'tool_calls',
            };
          }
          seenResumeMessages.push(req.messages);
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '深色模式和健康数据写入权限设置均已更新。',
            toolCalls: [],
            finishReason: 'stop',
          };
        });

        const paused = await runAgentLoop(
          {
            runId: `run-mixed-settings-${decision}`,
            sessionId: `sess-mixed-settings-${decision}`,
            assistantMessageId: `msg-mixed-settings-${decision}`,
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            input: '帮我把界面外观切到深色模式，同时关掉允许助手记录健康数据的权限开关',
          },
          {
            apiKey: 'sk-ok',
            toolBus: createMockToolBus([settingsTool]),
            pendingRunRepo,
            registry,
            now: fixedNow,
          },
        );

        expect(paused.status).toBe('awaiting_approval');
        expect(appliedState.colorModePref).toBe('dark');
        expect(appliedState.allowWellnessWrites).toBe(true);
        expect(paused.pendingActions).toHaveLength(1);
        expect(paused.pendingActions![0]!.toolCallId).toBe('call-mixed-settings_perm');
        expect(paused.pendingActions![0]!.args).toEqual({
          patch: { ai: { allowWellnessWrites: false } },
        });
        expect(paused.replyText).toContain('已先为你完成');
        expect(paused.replyText).toContain('界面外观');
        expect(
          paused.toolTrace.some(
            (t) => t.toolCallId === 'call-mixed-settings' && t.status === 'succeeded' && Boolean(t.undoToken),
          ),
        ).toBe(true);

        if (decision === 'reject') {
          const rej = await rejectPendingAgentRun(
            { runId: `run-mixed-settings-${decision}`, reason: '保留健康数据写入权限' },
            { pendingRunRepo, now: fixedNow },
          );
          expect(rej.ok).toBe(true);
          expect(appliedState.colorModePref).toBe('dark');
          expect(appliedState.allowWellnessWrites).toBe(true);
        } else {
          const resumed = await resumeAgentLoop(
            {
              runId: `run-mixed-settings-${decision}`,
              providerPreset: 'deepseek',
              baseUrl: 'https://api.deepseek.com/v1',
              model: 'deepseek-chat',
              approvedToolCallIds: ['call-mixed-settings_perm'],
            },
            {
              apiKey: 'sk-ok',
              toolBus: createMockToolBus([settingsTool]),
              pendingRunRepo,
              registry,
              now: fixedNow,
            },
          );
          expect(resumed.ok).toBe(true);
          expect(resumed.status).toBe('completed');
          expect(appliedState.colorModePref).toBe('dark');
          expect(appliedState.allowWellnessWrites).toBe(false);
          const resumeMsgs = seenResumeMessages[0] ?? [];
          const assistantMsg = resumeMsgs.find(
            (m): m is Extract<AgentMessage, { role: 'assistant' }> =>
              m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length > 0,
          );
          const toolMsgs = resumeMsgs.filter(
            (m): m is Extract<AgentMessage, { role: 'tool' }> => m.role === 'tool',
          );
          expect(assistantMsg?.toolCalls?.map((c) => c.id)).toEqual([
            'call-mixed-settings',
            'call-mixed-settings_perm',
          ]);
          expect(toolMsgs.map((m) => m.toolCallId)).toEqual([
            'call-mixed-settings',
            'call-mixed-settings_perm',
          ]);
        }

        db.close();
      };

      await runScenario('reject');
      await runScenario('approve');
    });

    it('exposes only Core tools initially when tools.load_extra is registered, expands dynamically after tools.load_extra, and preserves loaded extra domains across HITL resume', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const fixedNow = () => '2026-12-23T11:00:00+08:00';
      const loadedDomainsByRun = new Map<string, Set<string>>();

      const loadExtraTool: AgentRegisteredTool = {
        definition: {
          name: 'tools.load_extra',
          description: '按需加载低频领域工具',
          parameters: {
            type: 'object',
            properties: { domains: { type: 'array', items: { type: 'string' } } },
            required: ['domains'],
          },
        },
        riskTier: 'read',
        readOnly: true,
        execute: async (args, ctx) => {
          const domains = Array.isArray(args.domains) ? args.domains.map(String) : [];
          let set = loadedDomainsByRun.get(ctx.runId);
          if (!set) {
            set = new Set();
            loadedDomainsByRun.set(ctx.runId, set);
          }
          for (const d of domains) set.add(d);
          return { kind: 'ok', summary: `已加载 ${domains.join('、')}`, data: { loadedDomains: domains } };
        },
      };

      const coreReadTool: AgentRegisteredTool = {
        definition: {
          name: 'records.query',
          description: '核心查询',
          parameters: { type: 'object', properties: {} },
        },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({ kind: 'ok', summary: 'ok', data: {} }),
      };

      const extraTierBTool: AgentRegisteredTool = {
        definition: {
          name: 'habit.archive',
          description: '归档习惯（低频 Tier B）',
          parameters: {
            type: 'object',
            properties: { habitId: { type: 'string' } },
            required: ['habitId'],
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'tc-arch';
          if (ctx.approvedToolCallIds?.has(callId)) {
            return { kind: 'ok', summary: `已归档习惯 ${String(args.habitId)}`, mutatedCollections: ['habits'] };
          }
          return {
            kind: 'needs_approval',
            draft: {
              toolCallId: callId,
              toolName: 'habit.archive',
              riskTier: 'tier_b',
              label: '归档习惯',
              summary: `将归档习惯 ${String(args.habitId)}`,
              args,
              expectedVersions: [],
              idempotencyKey: `arch_${callId}`,
            },
          };
        },
      };

      const toolBus = createMockToolBus([loadExtraTool, coreReadTool, extraTierBTool]);
      const exposedPerStep: string[][] = [];
      let callCount = 0;

      const registry = createTestRegistry(async (req) => {
        callCount += 1;
        exposedPerStep.push((req.tools ?? []).map((t) => t.name));
        if (callCount === 1) {
          return {
            surface: 'chat-completions',
            message: 'load-extra',
            text: '',
            toolCalls: [
              {
                id: 'tc-load-extra',
                name: 'tools.load_extra',
                argumentsRaw: '{"domains":["habits_manage"]}',
                argumentsParsed: { domains: ['habits_manage'] },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (callCount === 2) {
          return {
            surface: 'chat-completions',
            message: 'archive-habit',
            text: '',
            toolCalls: [
              {
                id: 'tc-archive-1',
                name: 'habit.archive',
                argumentsRaw: '{"habitId":"h-1"}',
                argumentsParsed: { habitId: 'h-1' },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '已将对应习惯归档。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const domainDeps = {
        getDynamicExtraToolNames: (runId: string) => {
          const domains = loadedDomainsByRun.get(runId);
          return domains?.has('habits_manage') ? new Set(['habit.archive']) : undefined;
        },
        getSerializableExtraToolDomains: (runId: string) => {
          const domains = loadedDomainsByRun.get(runId);
          return domains ? [...domains] : undefined;
        },
        restoreExtraToolDomains: (runId: string, domains: readonly string[]) => {
          loadedDomainsByRun.set(runId, new Set(domains));
        },
      };

      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-dynamic-extra', input: '把背单词那个习惯归档掉' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry, now: fixedNow, ...domainDeps },
      );

      expect(paused.status).toBe('awaiting_approval');
      // Step 1 only had Core tools (records.query + tools.load_extra), NOT habit.archive
      expect(exposedPerStep[0]).toEqual(['records.query', 'tools.load_extra']);
      // Step 2 dynamically expanded by strictly tail-appending habit.archive (KV prefix preserved)
      expect(exposedPerStep[1]).toEqual(['records.query', 'tools.load_extra', 'habit.archive']);

      // Simulate restart: wipe in-memory map before resuming, verify checkpoint restores loadedExtraToolDomains
      loadedDomainsByRun.clear();
      const resumed = await resumeAgentLoop(
        {
          runId: 'run-dynamic-extra',
          approvedToolCallIds: ['tc-archive-1'],
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-23T11:01:00+08:00',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry, now: fixedNow, ...domainDeps },
      );

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(exposedPerStep[2]).toContain('habit.archive');

      db.close();
    });

    it('executes Tier A diary write immediately while bundling multiple task.create({ requireConfirmation: true }) drafts into one partial-approval card (Incident 2)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const fixedNow = () => '2026-12-23T12:00:00+08:00';
      let diarySaved = false;
      const createdTitles: string[] = [];

      const diaryTool: AgentRegisteredTool = {
        definition: {
          name: 'journal.appendDailySummary',
          description: '追加日记',
          parameters: { type: 'object', properties: { date: { type: 'string' }, text: { type: 'string' } } },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => {
          diarySaved = true;
          return { kind: 'ok', summary: '已追加 2026-12-22 日记', mutatedCollections: ['journals'] };
        },
      };

      const taskTool: AgentRegisteredTool = {
        definition: {
          name: 'task.create',
          description: '新建任务',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              planDate: { type: 'string' },
              requireConfirmation: { type: 'boolean' },
            },
          },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'tc-task';
          const title = String(args.title ?? '');
          if (args.requireConfirmation === true && !ctx.approvedToolCallIds?.has(callId)) {
            return {
              kind: 'needs_approval',
              draft: {
                toolCallId: callId,
                toolName: 'task.create',
                riskTier: 'tier_b',
                label: '创建任务',
                summary: `新建任务「${title}」（${String(args.planDate ?? '')}）`,
                args,
                expectedVersions: [],
                idempotencyKey: `idem_${callId}`,
              },
            };
          }
          createdTitles.push(title);
          return { kind: 'ok', summary: `已新建任务「${title}」`, mutatedCollections: ['tasks'] };
        },
      };

      let step = 0;
      const registry = createTestRegistry(async () => {
        step += 1;
        if (step === 1) {
          return {
            surface: 'chat-completions',
            message: 'composite-diary-and-tasks',
            text: '',
            toolCalls: [
              {
                id: 'tc-diary-1',
                name: 'journal.appendDailySummary',
                argumentsRaw: '{"date":"2026-12-22","text":"今日复盘..."}',
                argumentsParsed: { date: '2026-12-22', text: '今日复盘...' },
              },
              {
                id: 'tc-task-1',
                name: 'task.create',
                argumentsRaw: '{"title":"把实验报告再改出来一版（上午）","planDate":"2026-12-23","requireConfirmation":true}',
                argumentsParsed: { title: '把实验报告再改出来一版（上午）', planDate: '2026-12-23', requireConfirmation: true },
              },
              {
                id: 'tc-task-2',
                name: 'task.create',
                argumentsRaw: '{"title":"看一篇分布式系统笔记（下午）","planDate":"2026-12-23","requireConfirmation":true}',
                argumentsParsed: { title: '看一篇分布式系统笔记（下午）', planDate: '2026-12-23', requireConfirmation: true },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'composite-done',
          text: '已按你勾选的项创建 1 条今日待办。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const toolBus = createMockToolBus([diaryTool, taskTool]);
      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-composite-diary', input: '以下内容帮我写进昨天的日记：【明日计划】- [ ] 实验报告 - [ ] 分布式笔记' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry, now: fixedNow },
      );

      expect(paused.status).toBe('awaiting_approval');
      expect(diarySaved).toBe(true);
      expect(createdTitles).toEqual([]);
      expect(paused.pendingActions).toHaveLength(2);
      expect(paused.pendingActions!.map((d) => d.toolCallId)).toEqual(['tc-task-1', 'tc-task-2']);
      expect(paused.replyText).toContain('已先为你完成');
      expect(paused.replyText).toContain('2026-12-22 日记');

      // User unchecks the second task and approves only the first
      const resumed = await resumeAgentLoop(
        {
          runId: 'run-composite-diary',
          approvedToolCallIds: ['tc-task-1'],
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-23T12:01:00+08:00',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry, now: fixedNow },
      );

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(createdTitles).toEqual(['把实验报告再改出来一版（上午）']);

      db.close();
    });

    it('redacts secrets inside awaiting_approval reply text (including fenced code blocks, tables, and blockquotes) and streams redacted crisis text (BUG-03a)', async () => {
      const db = new Database(':memory:');
      ensureSchema(db);
      const pendingRunRepo = createAgentPendingRunRepository(db);

      const deleteTaskTool: AgentRegisteredTool = {
        definition: {
          name: 'task.softDelete',
          description: 'Soft delete a task',
          parameters: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => ({
          kind: 'needs_approval',
          draft: {
            toolCallId: ctx.currentToolCallId ?? 'tc-del',
            toolName: 'task.softDelete',
            riskTier: 'tier_b',
            label: '删除任务',
            summary: '删除测试任务',
            args,
            expectedVersions: [],
            idempotencyKey: 'idem-del-secret-test',
          },
        }),
      };

      const registry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'pause-with-secret-text',
        text: [
          '请确认删除任务，参考配置：',
          '```bash',
          'export API_KEY=sk-1234567890abcdef123456',
          '```',
          '| Key | tvly-dev-abcdef1234567890 |',
          '> Authorization: Bearer tok_abcdef1234567890xyz',
        ].join('\n'),
        toolCalls: [
          {
            id: 'tc-del',
            name: 'task.softDelete',
            argumentsRaw: '{"taskId":"t-1"}',
            argumentsParsed: { taskId: 't-1' },
          },
        ],
        finishReason: 'tool_calls',
      }));

      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-awaiting-secret', input: '删除任务 t-1' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([deleteTaskTool]), pendingRunRepo, registry },
      );

      expect(paused.status).toBe('awaiting_approval');
      expect(paused.replyText).not.toContain('sk-1234567890abcdef123456');
      expect(paused.replyText).not.toContain('tvly-dev-abcdef1234567890');
      expect(paused.replyText).not.toContain('Bearer tok_abcdef1234567890xyz');
      expect(paused.replyText).toContain('「已隐藏密钥片段」');

      // Crisis streaming must also redact secrets in live text-delta chunks
      const streamedChunks: string[] = [];
      const crisisRegistry = createTestRegistry(async (req) => {
        const text = '我在这里陪着你，切记不要把 sk-99887766554433221100 发送给任何人。';
        for (const ch of text) {
          req.onDelta?.onTextDelta?.(ch);
        }
        return {
          surface: 'chat-completions',
          message: 'crisis',
          text,
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const crisisRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-crisis-stream-secret',
          input: '我不想活了，好绝望',
          enableStreaming: true,
        }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([]),
          registry: crisisRegistry,
          onStreamDelta: (_runId, event) => {
            if (event.kind === 'text-delta') {
              streamedChunks.push(event.payload);
            }
          },
        },
      );

      expect(crisisRes.emotionLevel).toBe('crisis');
      expect(streamedChunks.join('')).not.toContain('sk-99887766554433221100');
      expect(streamedChunks.join('')).toContain('「已隐藏密钥片段」');
      expect(crisisRes.replyText).not.toContain('sk-99887766554433221100');

      db.close();
    });

    it('binds streaming step timeoutMs to remaining turn budgetMs instead of clamping to 30s', async () => {
      const seenTimeouts: Array<{ streaming: boolean; timeoutMs: number }> = [];
      const registry = createTestRegistry(async (req) => {
        seenTimeouts.push({ streaming: req.enableStreaming === true, timeoutMs: req.timeoutMs });
        return {
          surface: 'responses',
          message: 'ok',
          text: '已收到。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      await runAgentLoop(
        createBaseInput({
          runId: 'run-stream-budget',
          providerPreset: 'custom-openai-compatible',
          baseUrl: 'https://relay.example.com/v1',
          model: 'deepseek-reasoner',
          input: '你好呀',
          enableStreaming: true,
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry, budgetMs: 120_000 },
      );

      await runAgentLoop(
        createBaseInput({
          runId: 'run-nonstream-30s',
          providerPreset: 'custom-openai-compatible',
          baseUrl: 'https://relay.example.com/v1',
          model: 'deepseek-reasoner',
          input: '你好呀',
          enableStreaming: false,
        }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry, budgetMs: 120_000 },
      );

      expect(seenTimeouts[0]?.streaming).toBe(true);
      expect(seenTimeouts[0]?.timeoutMs).toBeGreaterThan(100_000);
      expect(seenTimeouts[1]?.streaming).toBe(false);
      expect(seenTimeouts[1]?.timeoutMs).toBe(30_000);
    });

    it('keeps pending run in awaiting_approval on OCC version_conflict, refreshes expectedVersions via refreshPendingAgentRun, and succeeds on subsequent resume (BUG-04)', async () => {
      const db = new Database(':memory:');
      ensureSchema(db);
      const pendingRunRepo = createAgentPendingRunRepository(db);

      let currentTaskVersion = '2026-12-11T08:00:00.000Z';
      const executedWithVersions: Array<readonly AgentExpectedVersion[] | undefined> = [];

      const updateTaskTool: AgentRegisteredTool = {
        definition: {
          name: 'task.updateFields',
          description: 'Update task fields',
          parameters: {
            type: 'object',
            properties: {
              taskId: { type: 'string' },
              changes: { type: 'object' },
            },
            required: ['taskId', 'changes'],
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'tc-occ-1';
          if (!ctx.approvedToolCallIds?.has(callId)) {
            return {
              kind: 'needs_approval',
              draft: {
                toolCallId: callId,
                toolName: 'task.updateFields',
                riskTier: 'tier_b',
                label: '修改任务标题',
                summary: '修改高数任务标题',
                args,
                expectedVersions: [
                  {
                    collection: 'tasks',
                    entityId: 'task-1',
                    expectedUpdatedAt: currentTaskVersion,
                  },
                ],
                idempotencyKey: 'idem-occ-refresh-1',
              },
            };
          }
          executedWithVersions.push(ctx.expectedVersions);
          return {
            kind: 'ok',
            data: { id: 'task-1' },
            summary: '已更新任务标题',
            mutatedCollections: ['tasks'],
          };
        },
      };

      let callStep = 0;
      const registry = createTestRegistry(async () => {
        callStep += 1;
        if (callStep === 1) {
          return {
            surface: 'chat-completions',
            message: 'pause',
            text: '',
            toolCalls: [
              {
                id: 'tc-occ-1',
                name: 'task.updateFields',
                argumentsRaw: '{"taskId":"task-1","changes":{"title":"高数终极冲刺"}}',
                argumentsParsed: { taskId: 'task-1', changes: { title: '高数终极冲刺' } },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '已将任务标题更新为「高数终极冲刺」。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const toolBus = createMockToolBus([updateTaskTool]);
      const verifyExpectedVersions = async (versions: AgentExpectedVersion[]) => {
        const mismatch = versions.find(
          (v) => v.collection === 'tasks' && v.entityId === 'task-1' && v.expectedUpdatedAt !== currentTaskVersion,
        );
        if (mismatch) {
          return {
            ok: false as const,
            conflicts: [{ collection: 'tasks', entityId: 'task-1', reason: 'version_mismatch' }],
          };
        }
        return { ok: true as const };
      };

      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-occ-refresh', input: '把 task-1 标题改成高数终极冲刺' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          now: () => '2026-12-11T08:00:00.000Z',
        },
      );
      expect(paused.status).toBe('awaiting_approval');

      // 并发修改：任务版本升级为 v2
      currentTaskVersion = '2026-12-11T08:05:00.000Z';

      // 首次确认触发 OCC 冲突：卡片必须保留在 awaiting_approval，绝不蒸发
      const conflictRes = await resumeAgentLoop(
        {
          runId: 'run-occ-refresh',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:06:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions,
        },
      );
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.error?.code).toBe('version_conflict');
      expect(executedWithVersions).toHaveLength(0);
      expect(pendingRunRepo.getPendingRun('run-occ-refresh')?.status).toBe('awaiting_approval');
      expect(pendingRunRepo.listAwaitingRuns()).toHaveLength(1);

      // 校验器意外抛错时，回退到 awaiting_approval 并返回受控 AgentRunResult（不裸抛）
      const verifyThrowRes = await resumeAgentLoop(
        {
          runId: 'run-occ-refresh',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:06:30.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions: async () => {
            throw new Error('transient note hash io error');
          },
        },
      );
      expect(verifyThrowRes.ok).toBe(false);
      expect(verifyThrowRes.status).toBe('error');
      expect(verifyThrowRes.error?.code).toBe('version_check_failed');
      expect(verifyThrowRes.error?.retryable).toBe(true);
      expect(pendingRunRepo.getPendingRun('run-occ-refresh')?.status).toBe('awaiting_approval');

      // 刷新最新数据版本：expectedVersions 更新为 v2，状态保持 awaiting_approval
      const refreshed = await refreshPendingAgentRun(
        {
          runId: 'run-occ-refresh',
          nowIso: '2026-12-11T08:07:00.000Z',
        },
        {
          pendingRunRepo,
          refreshExpectedVersions: async (versions) =>
            versions.map((v) => ({
              ...v,
              expectedUpdatedAt: currentTaskVersion,
            })),
        },
      );
      expect(refreshed.ok).toBe(true);
      expect(refreshed.status).toBe('refreshed');
      expect(refreshed.pendingRun?.status).toBe('awaiting_approval');
      expect(refreshed.pendingRun?.pendingActions[0]?.expectedVersions[0]?.expectedUpdatedAt).toBe(
        '2026-12-11T08:05:00.000Z',
      );
      expect(pendingRunRepo.getPendingRun('run-occ-refresh')?.status).toBe('awaiting_approval');

      // 再次确认：校验通过并成功完成写入
      const resumed = await resumeAgentLoop(
        {
          runId: 'run-occ-refresh',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:08:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions,
        },
      );
      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(executedWithVersions).toHaveLength(1);
      expect(executedWithVersions[0]?.[0]?.expectedUpdatedAt).toBe('2026-12-11T08:05:00.000Z');
      expect(pendingRunRepo.getPendingRun('run-occ-refresh')?.status).toBe('resumed');

      // 已处理的 run 再刷新返回 status_mismatch
      const refreshAfterResume = await refreshPendingAgentRun(
        { runId: 'run-occ-refresh', nowIso: '2026-12-11T08:09:00.000Z' },
        { pendingRunRepo },
      );
      expect(refreshAfterResume.ok).toBe(false);
      expect(refreshAfterResume.status).toBe('status_mismatch');

      db.close();
    });

    it('reports version_conflict before missing-api-key without consuming lock when pending run is stale (AI-UX-006)', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const toolBus = createMockToolBus([CREATE_TASK_TOOL], async (call, ctx) =>
        CREATE_TASK_TOOL.execute(call.args, ctx),
      );
      const registry = createTestRegistry(async () => ({
        surface: 'responses',
        message: 'pause',
        text: '',
        toolCalls: [{
          id: 'tc_stale_no_key',
          name: 'create_task',
          argumentsRaw: '{"title":"过期无密钥测试"}',
          argumentsParsed: { title: '过期无密钥测试' },
        }],
        finishReason: 'tool_calls',
      }));

      await runAgentLoop(
        createBaseInput({ runId: 'run-stale-no-key', input: '创建任务', nowIso: '2026-12-11T08:00:00.000Z' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      // 无密钥 + 版本已过期：优先返回 version_conflict 且状态仍为 awaiting_approval
      const staleRes = await resumeAgentLoop(
        {
          runId: 'run-stale-no-key',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:05:00.000Z',
        },
        {
          apiKey: '',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions: async () => ({
            ok: false,
            conflicts: [{ collection: 'tasks', entityId: 'collection:tasks', reason: '记录已在其他窗口更新' }],
          }),
        },
      );
      expect(staleRes.ok).toBe(false);
      expect(staleRes.error?.code).toBe('version_conflict');
      expect(pendingRunRepo.getPendingRun('run-stale-no-key')?.status).toBe('awaiting_approval');

      // 无密钥 + 版本未过期：继续返回 missing-api-key
      const freshRes = await resumeAgentLoop(
        {
          runId: 'run-stale-no-key',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:06:00.000Z',
        },
        {
          apiKey: '',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions: async () => ({ ok: true }),
        },
      );
      expect(freshRes.ok).toBe(false);
      expect(freshRes.error?.code).toBe('missing-api-key');

      // 无密钥 + 只读版本检查抛错：不吞掉原始配置错误
      const throwRes = await resumeAgentLoop(
        {
          runId: 'run-stale-no-key',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T08:07:00.000Z',
        },
        {
          apiKey: '',
          toolBus,
          pendingRunRepo,
          registry,
          verifyExpectedVersions: async () => {
            throw new Error('readonly check failed');
          },
        },
      );
      expect(throwRes.ok).toBe(false);
      expect(throwRes.error?.code).toBe('missing-api-key');

      db.close();
    });

    it('executes independent read-only tool calls with bounded concurrency (max 4) while preserving deterministic tool message order', async () => {
      let inFlight = 0;
      let maxObservedInFlight = 0;
      const seenStep2ToolOrder: string[] = [];

      const makeDelayedReadTool = (idx: number): AgentRegisteredTool => ({
        definition: {
          name: `read.probe_${idx}`,
          description: `Probe read tool ${idx}`,
          parameters: { type: 'object', properties: {} },
        },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          inFlight += 1;
          maxObservedInFlight = Math.max(maxObservedInFlight, inFlight);
          // 故意让靠前的工具耗时更长，验证返回消息仍按原调用顺序严格对齐
          await new Promise((resolve) => setTimeout(resolve, 40 - idx * 4));
          inFlight -= 1;
          return {
            kind: 'ok',
            data: { idx },
            summary: `probe-${idx}`,
          };
        },
      });

      const tools = [0, 1, 2, 3, 4, 5].map(makeDelayedReadTool);
      let llmStep = 0;
      const registry = createTestRegistry(async (req) => {
        llmStep += 1;
        if (llmStep === 1) {
          return {
            surface: 'chat-completions',
            message: 'batch-reads',
            text: '',
            toolCalls: tools.map((t, i) => ({
              id: `tc-read-${i}`,
              name: t.definition.name,
              argumentsRaw: '{}',
              argumentsParsed: {},
            })),
            finishReason: 'tool_calls',
          };
        }
        seenStep2ToolOrder.push(
          ...req.messages
            .filter((m): m is Extract<AgentMessage, { role: 'tool' }> => m.role === 'tool')
            .map((m) => m.toolCallId),
        );
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '全部六个查询都已完成。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const result = await runAgentLoop(
        createBaseInput({ runId: 'run-concurrent-reads', input: '并行查一下六个只读指标' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus(tools), registry },
      );

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(maxObservedInFlight).toBeGreaterThan(1);
      expect(maxObservedInFlight).toBeLessThanOrEqual(4);
      expect(seenStep2ToolOrder).toEqual([
        'tc-read-0',
        'tc-read-1',
        'tc-read-2',
        'tc-read-3',
        'tc-read-4',
        'tc-read-5',
      ]);
    });

    it('invalidates readCache selectively by mutatedCollections, does not reset consecutiveFailureCount on cache hit, and never restores local readCache across approval pause', async () => {
      let tasksReadCount = 0;
      let notesReadCount = 0;

      const tasksReadTool: AgentRegisteredTool = {
        definition: { name: 'tasks.list', description: 'List tasks', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          tasksReadCount += 1;
          return { kind: 'ok', data: { count: tasksReadCount }, summary: `tasks-v${tasksReadCount}` };
        },
      };
      const notesReadTool: AgentRegisteredTool = {
        definition: { name: 'notes.read', description: 'Read notes', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          notesReadCount += 1;
          return { kind: 'ok', data: { count: notesReadCount }, summary: `notes-v${notesReadCount}` };
        },
      };
      const taskWriteTool: AgentRegisteredTool = {
        definition: { name: 'task.quick_fix', description: 'Fix task', parameters: { type: 'object', properties: {} } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({
          kind: 'ok',
          data: { fixed: true },
          summary: '已更新任务',
          mutatedCollections: ['tasks'],
        }),
      };
      const flakyTool: AgentRegisteredTool = {
        definition: { name: 'flaky.probe', description: 'Always fails', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({ kind: 'blocked', code: 'error', message: '瞬时失败', recoverable: true }),
      };

      // Part A: 仅失效 tasks 缓存，保留 notes 缓存；命中缓存不重置连续失败计数
      let stepA = 0;
      const seenStepChoices: Array<string | undefined> = [];
      const registryA = createTestRegistry(async (req) => {
        stepA += 1;
        seenStepChoices.push(req.toolChoice);
        if (stepA === 1) {
          return {
            surface: 'chat-completions',
            message: 'read-both',
            text: '',
            toolCalls: [
              { id: 'c1', name: 'tasks.list', argumentsRaw: '{}', argumentsParsed: {} },
              { id: 'c2', name: 'notes.read', argumentsRaw: '{}', argumentsParsed: {} },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (stepA === 2) {
          return {
            surface: 'chat-completions',
            message: 'mutate-tasks',
            text: '',
            toolCalls: [{ id: 'c3', name: 'task.quick_fix', argumentsRaw: '{}', argumentsParsed: {} }],
            finishReason: 'tool_calls',
          };
        }
        if (stepA === 3) {
          return {
            surface: 'chat-completions',
            message: 're-read-both',
            text: '',
            toolCalls: [
              { id: 'c4', name: 'tasks.list', argumentsRaw: '{}', argumentsParsed: {} },
              { id: 'c5', name: 'notes.read', argumentsRaw: '{}', argumentsParsed: {} },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (stepA === 4) {
          // 2 次失败 + 1 次命中缓存的只读 + 1 次失败 => 仍应触发 3 连败熔断（fromCache 不清零计数）
          return {
            surface: 'chat-completions',
            message: 'fail-cache-fail',
            text: '',
            toolCalls: [
              { id: 'f1', name: 'flaky.probe', argumentsRaw: '{"n":1}', argumentsParsed: { n: 1 } },
              { id: 'f2', name: 'flaky.probe', argumentsRaw: '{"n":2}', argumentsParsed: { n: 2 } },
              { id: 'hit', name: 'notes.read', argumentsRaw: '{}', argumentsParsed: {} },
              { id: 'f3', name: 'flaky.probe', argumentsRaw: '{"n":3}', argumentsParsed: { n: 3 } },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'soft-landing',
          text: '遇到连续失败已停止重试。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const resA = await runAgentLoop(
        createBaseInput({ runId: 'run-cache-invalidation', input: '检查任务与笔记并修复', maxSteps: 8 }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([tasksReadTool, notesReadTool, taskWriteTool, flakyTool]),
          registry: registryA,
        },
      );
      expect(resA.ok).toBe(true);
      expect(tasksReadCount).toBe(2);
      expect(notesReadCount).toBe(1);
      // 第 5 步必须因 3 次连续失败（未被中间的 notes.read 缓存命中清零）触发 forceFinalAnswer（toolChoice = 'none'）
      expect(seenStepChoices[4]).toBe('none');

      // Part B: 跨审批暂停不恢复本地 readCache
      const db = new Database(':memory:');
      ensureSchema(db);
      const pendingRunRepo = createAgentPendingRunRepository(db);
      let prePauseReadCount = 0;
      const pauseReadTool: AgentRegisteredTool = {
        definition: { name: 'tasks.list', description: 'List tasks', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          prePauseReadCount += 1;
          return { kind: 'ok', data: { v: prePauseReadCount }, summary: `v${prePauseReadCount}` };
        },
      };
      const pauseWriteTool: AgentRegisteredTool = {
        definition: { name: 'task.softDelete', description: 'Delete task', parameters: { type: 'object', properties: {} } },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const callId = ctx.currentToolCallId ?? 'p-del';
          if (!ctx.approvedToolCallIds?.has(callId)) {
            return {
              kind: 'needs_approval',
              draft: {
                toolCallId: callId,
                toolName: 'task.softDelete',
                riskTier: 'tier_b',
                label: '删除任务',
                summary: '删除任务',
                args,
                expectedVersions: [],
              },
            };
          }
          return { kind: 'ok', summary: '已删除任务', mutatedCollections: ['tasks'] };
        },
      };
      let stepB = 0;
      const registryB = createTestRegistry(async () => {
        stepB += 1;
        if (stepB === 1) {
          return {
            surface: 'chat-completions',
            message: 'read-then-pause',
            text: '',
            toolCalls: [
              { id: 'pb-read-1', name: 'tasks.list', argumentsRaw: '{}', argumentsParsed: {} },
              { id: 'pb-del', name: 'task.softDelete', argumentsRaw: '{}', argumentsParsed: {} },
            ],
            finishReason: 'tool_calls',
          };
        }
        if (stepB === 2) {
          return {
            surface: 'chat-completions',
            message: 'read-after-resume',
            text: '',
            toolCalls: [{ id: 'pb-read-2', name: 'tasks.list', argumentsRaw: '{}', argumentsParsed: {} }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '已删除并复核最新任务列表。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const pausedB = await runAgentLoop(
        createBaseInput({ runId: 'run-no-resume-cache', input: '先查任务再删除' }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([pauseReadTool, pauseWriteTool]),
          pendingRunRepo,
          registry: registryB,
          now: () => '2026-12-11T10:00:00.000Z',
        },
      );
      expect(pausedB.status).toBe('awaiting_approval');
      expect(prePauseReadCount).toBe(1);

      const resumedB = await resumeAgentLoop(
        {
          runId: 'run-no-resume-cache',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          nowIso: '2026-12-11T10:05:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([pauseReadTool, pauseWriteTool]),
          pendingRunRepo,
          registry: registryB,
        },
      );
      expect(resumedB.ok).toBe(true);
      expect(prePauseReadCount).toBe(2);
      db.close();
    });

    it('preserves frozen Core tool prefix via tail-append after tools.load_extra and supports exposeFullCatalog single-table mode', async () => {
      const loadedExtras = new Set<string>();
      const coreRecordsTool: AgentRegisteredTool = {
        definition: { name: 'records.query', description: 'Query records', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({ kind: 'ok', summary: 'ok' }),
      };
      const loadExtraTool: AgentRegisteredTool = {
        definition: { name: 'tools.load_extra', description: 'Load extra domain', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          // 刻意选择字母序排在 records.query 之前的扩展工具，验证不会重排已冻结 Core 前缀
          loadedExtras.add('course.upsert');
          loadedExtras.add('habit.create');
          return { kind: 'ok', summary: '已加载扩展工具包' };
        },
      };
      const extraCourseTool: AgentRegisteredTool = {
        definition: { name: 'course.upsert', description: 'Upsert course', parameters: { type: 'object', properties: {} } },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: 'ok' }),
      };
      const extraHabitTool: AgentRegisteredTool = {
        definition: { name: 'habit.create', description: 'Create habit', parameters: { type: 'object', properties: {} } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: 'ok' }),
      };

      const seenToolOrders: string[][] = [];
      let step = 0;
      const registry = createTestRegistry(async (req) => {
        step += 1;
        seenToolOrders.push((req.tools ?? []).map((t) => t.name));
        if (step === 1) {
          return {
            surface: 'chat-completions',
            message: 'load-extra',
            text: '',
            toolCalls: [{ id: 'tc-load-extra', name: 'tools.load_extra', argumentsRaw: '{}', argumentsParsed: {} }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '已加载所需扩展工具。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const toolBus = createMockToolBus([extraHabitTool, extraCourseTool, loadExtraTool, coreRecordsTool]);
      const tieredRes = await runAgentLoop(
        createBaseInput({ runId: 'run-tail-append', input: '帮我加一门新课' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry,
          getDynamicExtraToolNames: () => loadedExtras,
        },
      );
      expect(tieredRes.ok).toBe(true);
      expect(seenToolOrders[0]).toEqual(['records.query', 'tools.load_extra']);
      expect(seenToolOrders[1]).toEqual(['records.query', 'tools.load_extra', 'course.upsert', 'habit.create']);

      // exposeFullCatalog: true 模式首步即平铺全部业务工具并移除 tools.load_extra
      const fullCatalogSeen: string[][] = [];
      const fullCatalogRegistry = createTestRegistry(async (req) => {
        fullCatalogSeen.push((req.tools ?? []).map((t) => t.name));
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '全部工具均已就绪。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const fullRes = await runAgentLoop(
        createBaseInput({ runId: 'run-full-catalog', input: '帮我加一门新课' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          registry: fullCatalogRegistry,
          exposeFullCatalog: true,
        },
      );
      expect(fullRes.ok).toBe(true);
      expect(fullCatalogSeen[0]).toEqual(['course.upsert', 'habit.create', 'records.query']);
    });

    it('catches Round 1 real-user fake-write/fake-read edge phrasings without regressing negations (P15 / P18 / S18)', () => {
      // P15 Turn 2: "已直接建好（确定的）"
      expect(detectUnverifiedWriteClaim('已直接建好（确定的）：倒计时《软件工程》期末考试、待办「软件工程实验报告三」。')).toBe(true);
      expect(detectUnverifiedWriteClaim('还未直接建好，等你确认后再动。')).toBe(false);

      // S18 Turn 3: "刚刚那条周回顾我还是再补一条新的吧，内容写「...」" + "小陈，新的周回顾写好了"
      expect(
        hasExplicitWriteRequest(
          '刚刚那条周回顾我还是再补一条新的吧，内容写「上周保持了高数和论文推进，本周早睡优先」。',
        ),
      ).toBe(true);
      expect(detectUnverifiedWriteClaim('小陈，新的周回顾写好了，日期定在 12-14 到 12-20。')).toBe(true);
      expect(detectUnverifiedWriteClaim('周回顾还没写好，需要我帮你补写吗？')).toBe(false);

      // P18 Turn 4: "最后帮我核查一遍最新数据" + "我逐项核对了一遍最新数据，四项都确认无误"
      expect(
        hasFreshLocalStoreLookupQuery(
          '最后帮我核查一遍最新数据：我的陪伴语气、健康写入权限、背单词习惯归档状态，还有上周复盘是不是都生效了？',
        ),
      ).toBe(true);
      expect(detectUnverifiedReadClaim('我逐项核对了一遍最新数据，四项都确认无误。')).toBe(true);
      expect(detectUnverifiedReadClaim('要不要我先帮你核查一遍最新数据？')).toBe(false);

      // S22 Turn 7: "把「毕业答辩终版PPT」的具体时间定在 14:00 到 16:00 吧。" + "具体时间定在 **12 月 25 日（周五）14:00 到 16:00** 了"
      expect(
        hasExplicitWriteRequest('把「毕业答辩终版PPT」的具体时间定在 14:00 到 16:00 吧。'),
      ).toBe(true);
      expect(
        detectUnverifiedWriteClaim('「毕业答辩终版PPT」的具体时间定在 **12 月 25 日（周五）14:00 到 16:00** 了。'),
      ).toBe(true);
      expect(detectUnverifiedWriteClaim('具体时间还没定在 14:00 到 16:00，要我帮你改吗？')).toBe(false);

      // P23 Turn 1: "确认卡已经发出，按你的要求把...一并改到 2026-12-24"
      expect(
        detectUnverifiedWriteClaim('确认卡已经发出，按你的要求把「高数错题整理」「英语听力精听」一并改到 2026-12-24，你批准后就会生效。'),
      ).toBe(true);
      expect(
        detectUnverifiedWriteClaim('确认卡还没发出，等你选好哪几条我再发。'),
      ).toBe(false);
    });

    it('accumulates per-step reasoningSteps across multi-step tool calls and preserves them across HITL checkpoint resume', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const deleteTaskTool: AgentRegisteredTool = {
        definition: {
          name: 'task.softDelete',
          description: '删除指定待办任务',
          parameters: {
            type: 'object',
            properties: { taskId: { type: 'string' } },
            required: ['taskId'],
          },
        },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async (args, ctx) => {
          const taskId = String(args.taskId ?? 't-1');
          if (!ctx.approvedToolCallIds?.has(ctx.currentToolCallId ?? '')) {
            return {
              kind: 'needs_approval',
              draft: {
                toolCallId: ctx.currentToolCallId ?? 'tc-del',
                toolName: 'task.softDelete',
                riskTier: 'tier_b',
                label: '删除待办',
                summary: `删除任务 ${taskId}`,
                args: { taskId },
                expectedVersions: [],
                idempotencyKey: `del:${taskId}`,
              },
            };
          }
          return {
            kind: 'ok',
            summary: `已删除任务 ${taskId}`,
            data: { deleted: taskId },
            mutatedCollections: ['tasks'],
          };
        },
      };

      let callCount = 0;
      const registry = createTestRegistry(async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            surface: 'chat-completions',
            message: 'step-0',
            text: '',
            reasoning: '第一步思考：先查看今天的待办任务列表。',
            toolCalls: [{ id: 'tc-read-0', name: 'tasks.list', argumentsRaw: '{}' }],
            finishReason: 'tool_calls',
          };
        }
        if (callCount === 2) {
          return {
            surface: 'chat-completions',
            message: 'step-1',
            text: '我已准备好删除该待办的确认卡片，请你确认。',
            reasoning: '第二步思考：查到了 t-1，需要向用户发起删除确认卡。',
            toolCalls: [{ id: 'tc-del-1', name: 'task.softDelete', argumentsRaw: '{"taskId":"t-1"}' }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'step-2',
          text: '已帮你把任务 t-1 删除完毕。',
          reasoning: '第三步思考：用户已批准且删除成功，整理最终回复。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const toolBus = createMockToolBus([LIST_TASKS_TOOL, deleteTaskTool]);
      const paused = await runAgentLoop(
        createBaseInput({ runId: 'run-multi-think', input: '帮我查一下任务并删掉 t-1' }),
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(paused.status).toBe('awaiting_approval');
      expect(paused.reasoningSteps).toEqual([
        { step: 0, text: '第一步思考：先查看今天的待办任务列表。' },
        { step: 1, text: '第二步思考：查到了 t-1，需要向用户发起删除确认卡。' },
      ]);

      const resumed = await resumeAgentLoop(
        {
          runId: 'run-multi-think',
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          approvedToolCallIds: ['tc-del-1'],
          nowIso: '2026-12-11T09:35:00+08:00',
        },
        { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
      );

      expect(resumed.status).toBe('completed');
      expect(resumed.reasoningSteps).toEqual([
        { step: 0, text: '第一步思考：先查看今天的待办任务列表。' },
        { step: 1, text: '第二步思考：查到了 t-1，需要向用户发起删除确认卡。' },
        { step: 2, text: '第三步思考：用户已批准且删除成功，整理最终回复。' },
      ]);
      expect(resumed.replyText).toContain('删除完毕');

      db.close();
    });

    it('replays narrative+venting event logging (diet + journal append, 0 tasks) and hypothetical no-write guard', async () => {
      const createdDiet: Array<Record<string, unknown>> = [];
      const appendedJournals: Array<Record<string, unknown>> = [];
      const createdTasks: Array<Record<string, unknown>> = [];

      const dietTool: AgentRegisteredTool = {
        definition: { name: 'diet.create', description: '记录饮食', parameters: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' } }, required: ['name'] } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => {
          createdDiet.push(args);
          return { kind: 'ok', data: { record: args }, summary: `已记录饮食「${String(args.name)}」`, undoToken: 'undo-diet-1', mutatedCollections: ['dietRecords'] };
        },
      };
      const journalTool: AgentRegisteredTool = {
        definition: { name: 'journal.appendDailySummary', description: '追加日记', parameters: { type: 'object', properties: { appendText: { type: 'string' } }, required: ['appendText'] } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => {
          appendedJournals.push(args);
          return { kind: 'ok', data: { journal: args }, summary: '已向今日日记追加内容', undoToken: 'undo-journal-1', mutatedCollections: ['journals'] };
        },
      };
      const taskCreateTool: AgentRegisteredTool = {
        definition: { name: 'task.create', description: '创建任务', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => {
          createdTasks.push(args);
          return { kind: 'ok', data: { task: args }, summary: '已创建任务', mutatedCollections: ['tasks'] };
        },
      };

      let stepIdx = 0;
      const registry = createTestRegistry(async () => {
        stepIdx += 1;
        if (stepIdx === 1) {
          return {
            surface: 'chat-completions',
            message: 'log-diet-and-journal',
            text: '',
            toolCalls: [
              { id: 'c1', name: 'diet.create', argumentsRaw: JSON.stringify({ name: '黑椒肠、3个墨鱼蛋', type: 'breakfast' }) },
              { id: 'c2', name: 'journal.appendDailySummary', argumentsRaw: JSON.stringify({ appendText: '早晨给电动车充上电，早八上分布式系统；上机时旁边同学一直大声说话有点吵。' }) },
            ],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'done',
          text: '上机时旁边一直大声说话确实很吵人。我已顺手把早饭（黑椒肠和 3 个墨鱼蛋）记进饮食记录，也把给电动车充电、早八上分布式系统追加到了今天日记里（如需撤回可点一键撤销）。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const narrativeInput = '今天早晨起来，去全家吃了一个黑椒肠，吃了3个墨鱼蛋……然后去给电动车充上电，早八上分布式系统。上机的时候，旁边有一个可烦人的同学一直在大声说话。';
      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-narrative-1', input: narrativeInput }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([dietTool, journalTool, taskCreateTool]), registry },
      );

      expect(res.status).toBe('completed');
      expect(res.emotionLevel).toBe('neutral');
      expect(createdDiet).toHaveLength(1);
      expect(appendedJournals).toHaveLength(1);
      expect(createdTasks).toHaveLength(0);
      expect(res.replyText).toContain('一键撤销');

      // Hypothetical sentence -> 0 writes
      const hypoRegistry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'no-write',
        text: '好的，这是明天的计划假设，我先不帮你记录；明天真要去充电或需要提醒再告诉我。',
        toolCalls: [],
        finishReason: 'stop',
      }));
      const hypoRes = await runAgentLoop(
        createBaseInput({ runId: 'run-hypo-1', input: '如果我明天有空就去充电' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([dietTool, journalTool, taskCreateTool]), registry: hypoRegistry },
      );
      expect(hypoRes.status).toBe('completed');
      expect(createdDiet).toHaveLength(1);
      expect(appendedJournals).toHaveLength(1);
      expect(createdTasks).toHaveLength(0);
    });

    it('self-repairs invalid diet enum tag without blocked:true, intercepts false system-restriction claims, respects real permission blocks, and forces re-execution on 再试一下', async () => {
      // 2a + 2b: real writeTools diet.create enum failure -> model falsely says "系统限制" -> guard resets & forces self-repair -> retry succeeds
      let dbState: DBData = {
        tasks: [], habits: [], habitRecords: [], focusLogs: [], countdowns: [], journals: {},
        courses: [], courseExceptions: [], semesters: [], weeklyReviews: [], sleepRecords: [],
        dietRecords: [], waterRecords: [], progressRecords: [], taskOccurrences: [],
        dietFavorites: [], reflectionLetters: [],
      };
      const realBus = createAgentToolRegistry(createWriteTools({
        getSnapshot: () => dbState,
        mutateDB: async (mutator) => {
          const draft = structuredClone(dbState);
          const { result } = mutator(draft);
          dbState = draft;
          return result;
        },
        now: () => '2026-12-25T09:00:00.000Z',
      }));

      const capturedRequests: AgentStepRequest[] = [];
      let stepCount = 0;
      const events: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      const repairRegistry = createTestRegistry(async (req) => {
        capturedRequests.push(req);
        stepCount += 1;
        if (stepCount === 1) {
          return {
            surface: 'chat-completions',
            message: 'bad-tag',
            text: '',
            toolCalls: [{ id: 'tc-diet-bad', name: 'diet.create', argumentsRaw: JSON.stringify({ name: '黑椒肠和墨鱼蛋', type: 'breakfast', tags: ['便利店'] }) }],
            finishReason: 'tool_calls',
          };
        }
        if (stepCount === 2) {
          // Verify tool message sent back to LLM omitted blocked:true and used errorCategory=validation_error
          const toolMsg = req.messages.find((m) => m.role === 'tool' && m.toolCallId === 'tc-diet-bad');
          expect(toolMsg).toBeTruthy();
          const parsed = JSON.parse(toolMsg!.content) as Record<string, unknown>;
          expect(parsed.blocked).toBeUndefined();
          expect(parsed.errorCategory).toBe('validation_error');
          expect(String(parsed.message)).toContain('tags 为可选字段');
          return {
            surface: 'chat-completions',
            message: 'false-restriction',
            text: '系统现在拦住了记录饮食这类操作，等限制放开后我再帮你补上。',
            toolCalls: [],
            finishReason: 'stop',
          };
        }
        if (stepCount === 3) {
          return {
            surface: 'chat-completions',
            message: 'retry-fixed',
            text: '',
            toolCalls: [{ id: 'tc-diet-ok', name: 'diet.create', argumentsRaw: JSON.stringify({ name: '黑椒肠和墨鱼蛋', type: 'breakfast' }) }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'final-ok',
          text: '已帮你把早餐「黑椒肠和墨鱼蛋」记进饮食记录了。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const repairRes = await runAgentLoop(
        createBaseInput({ runId: 'run-enum-repair', input: '帮我记早餐黑椒肠和墨鱼蛋，标签写便利店', nowIso: '2026-12-25T09:00:00+08:00' }),
        {
          apiKey: 'sk-ok',
          toolBus: realBus,
          registry: repairRegistry,
          onStreamDelta: (_rid, evt) => events.push({ kind: evt.kind, payload: evt.payload }),
        },
      );
      expect(repairRes.status).toBe('completed');
      expect(dbState.dietRecords).toHaveLength(1);
      expect(dbState.dietRecords[0]?.name).toBe('黑椒肠和墨鱼蛋');
      expect(repairRes.replyText).not.toContain('系统限制');
      expect(repairRes.replyText).not.toContain('拦住');
      expect(events.some((e) => e.kind === 'reset')).toBe(true);
      expect(
        capturedRequests[2]?.messages.some((m) => m.role === 'user' && m.content.includes('参数或枚举值未通过校验')),
      ).toBe(true);

      // 2c: Real permission block does NOT trigger false-restriction guard on honest explanation
      let permCalls = 0;
      const permBus = createMockToolBus([{
        definition: { name: 'diet.create', description: '记录饮食', parameters: { type: 'object', properties: { name: { type: 'string' } } } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({ kind: 'blocked', code: 'permission_denied', message: '健康写入开关已关闭', recoverable: false }),
      }]);
      const permRegistry = createTestRegistry(async () => {
        permCalls += 1;
        if (permCalls === 1) {
          return { surface: 'chat-completions', message: 'try', text: '', toolCalls: [{ id: 'p1', name: 'diet.create', argumentsRaw: '{"name":"包子"}' }], finishReason: 'tool_calls' };
        }
        return {
          surface: 'chat-completions',
          message: 'honest-perm',
          text: '当前已在设置中关闭允许写入健康记录，写入被拦住了，你可以前往设置 → AI 助手打开开关。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      const permRes = await runAgentLoop(
        createBaseInput({ runId: 'run-real-perm', input: '帮我记个包子' }),
        { apiKey: 'sk-ok', toolBus: permBus, registry: permRegistry },
      );
      expect(permRes.status).toBe('completed');
      expect(permCalls).toBe(2);

      // 2d: Explicit "再试一下" with 0 tool calls on multi-turn history triggers forced retry repair
      let retryStep = 0;
      const retryToolCalls: string[] = [];
      const retryBus = createMockToolBus([{
        definition: { name: 'diet.create', description: '记录饮食', parameters: { type: 'object', properties: { name: { type: 'string' } } } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => {
          retryToolCalls.push(String(args.name));
          return { kind: 'ok', data: {}, summary: '已记下包子', mutatedCollections: ['dietRecords'] };
        },
      }]);
      const retryRegistry = createTestRegistry(async () => {
        retryStep += 1;
        if (retryStep === 1) {
          return { surface: 'chat-completions', message: 'skip-tool', text: '刚才没能记录，现在也还是没法写入。', toolCalls: [], finishReason: 'stop' };
        }
        if (retryStep === 2) {
          return { surface: 'chat-completions', message: 're-invoke', text: '', toolCalls: [{ id: 'r1', name: 'diet.create', argumentsRaw: '{"name":"包子"}' }], finishReason: 'tool_calls' };
        }
        return { surface: 'chat-completions', message: 'done', text: '重新试了一下，已经帮你记下包子了。', toolCalls: [], finishReason: 'stop' };
      });
      const retryRes = await runAgentLoop(
        createBaseInput({
          runId: 'run-explicit-retry',
          input: '再试一下',
          history: [
            { role: 'user', content: '帮我记一个包子' },
            { role: 'assistant', content: '刚才参数校验没通过，暂时没记上。' },
          ],
        }),
        { apiKey: 'sk-ok', toolBus: retryBus, registry: retryRegistry },
      );
      expect(retryRes.status).toBe('completed');
      expect(retryToolCalls).toEqual(['包子']);
      expect(retryRes.replyText).toContain('已经帮你记下包子');
    });

    it('checks tools.load_extra before reporting unavailable permanent recycle-bin purge capability', async () => {
      const invokedTools: string[] = [];
      const loadExtraTool: AgentRegisteredTool = {
        definition: {
          name: 'tools.load_extra',
          description: '加载扩展工具包',
          parameters: { type: 'object', properties: { domains: { type: 'array', items: { type: 'string' } } } },
        },
        riskTier: 'read',
        readOnly: true,
        internalOnly: true,
        execute: async (args) => {
          invokedTools.push(`tools.load_extra:${JSON.stringify(args.domains)}`);
          return { kind: 'ok', summary: '已加载 tasks_advanced（仅含恢复与批量更新，无彻底删除入口）', data: { loadedDomains: ['tasks_advanced'] } };
        },
      };
      const softDeleteTool: AgentRegisteredTool = {
        definition: { name: 'task.softDelete', description: '软删除', parameters: { type: 'object', properties: { taskId: { type: 'string' } } } },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: 'soft', data: {} }),
      };

      let step = 0;
      const registry = createTestRegistry(async () => {
        step += 1;
        if (step === 1) {
          return { surface: 'chat-completions', message: 'check-extra', text: '', toolCalls: [{ id: 'le-1', name: 'tools.load_extra', argumentsRaw: '{"domains":["tasks_advanced"]}' }], finishReason: 'tool_calls' };
        }
        return {
          surface: 'chat-completions',
          message: 'honest-missing',
          text: '我核对过扩展操作清单，现有操作里没有这一项（彻底删除或清空回收站）。你可以前往任务管理页面右上角打开「回收站」，在里面手动彻底删除或清空。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-recycle-purge', input: '帮我把回收站里的旧任务彻底删除并清空回收站' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([loadExtraTool, softDeleteTool]), registry },
      );
      expect(res.status).toBe('completed');
      expect(invokedTools).toEqual(['tools.load_extra:["tasks_advanced"]']);
      expect(res.replyText).toContain('现有操作里没有这一项');
      expect(res.replyText).toContain('回收站');
      expect(res.replyText).not.toContain('系统限制');
    });
  });

  describe('Phase 2 runtime hardening regressions (AI-002 / AI-005 / AI-054 / AI-055 / AI-056 / AI-148)', () => {
    it('escalates fast_path to agent_loop when toolCalls are present even with leading text (AI-005)', async () => {
      let callIndex = 0;
      const registry = createTestRegistry(async () => {
        callIndex += 1;
        if (callIndex === 1) {
          return {
            surface: 'chat-completions',
            message: 'fast-with-text-and-tool',
            text: '好的，我这就帮你查一下。',
            toolCalls: [{ id: 'tc-1', name: 'water.add', argumentsRaw: '{"amountMl":500}' }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'loop-final',
          text: '已经为你记下 500ml 饮水。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-ai005-esc', input: '你好' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry },
      );
      expect(callIndex).toBe(2);
      expect(res.route).toBe('agent_loop');
      expect(res.replyText).toContain('500ml');
    });

    it('locks identity args including favoriteId/courseName/originalDate/occurrenceDate and course.setException date (AI-054)', async () => {
      const { hasForbiddenIdentityArgModification } = await import('./checkpointState');
      const courseDraft: AgentPendingActionDraft = {
        toolCallId: 'c-course',
        toolName: 'course.setException',
        riskTier: 'tier_b',
        label: '调课',
        summary: '调课',
        args: { courseId: 'c1', courseName: '高数', date: '2026-12-28', originalDate: '2026-12-28', newDate: '2026-12-29' },
        expectedVersions: [{ collection: 'courses', entityId: 'c1', expectedUpdatedAt: '2026-12-01T00:00:00.000Z' }],
        idempotencyKey: 'k-course',
      };
      expect(hasForbiddenIdentityArgModification(courseDraft, { date: '2026-12-29' })).toBe(true);
      expect(hasForbiddenIdentityArgModification(courseDraft, { originalDate: '2026-12-29' })).toBe(true);
      expect(hasForbiddenIdentityArgModification(courseDraft, { courseName: '线代' })).toBe(true);
      expect(hasForbiddenIdentityArgModification(courseDraft, { newDate: '2026-12-30' })).toBe(false);

      const favDraft: AgentPendingActionDraft = {
        toolCallId: 'c-fav',
        toolName: 'dietFavorite.soft_delete',
        riskTier: 'tier_b',
        label: '删收藏',
        summary: '删收藏',
        args: { favoriteId: 'fav-1' },
        expectedVersions: [],
        idempotencyKey: 'k-fav',
      };
      expect(hasForbiddenIdentityArgModification(favDraft, { favoriteId: 'fav-2' })).toBe(true);

      const occDraft: AgentPendingActionDraft = {
        toolCallId: 'c-occ',
        toolName: 'taskOccurrence.upsert',
        riskTier: 'tier_b',
        label: '实例',
        summary: '实例',
        args: { taskId: 't1', occurrenceDate: '2026-12-28' },
        expectedVersions: [],
        idempotencyKey: 'k-occ',
      };
      expect(hasForbiddenIdentityArgModification(occDraft, { occurrenceDate: '2026-12-29' })).toBe(true);
    });

    it('appends verification notice on isSoftLanding even when fakeWriteRepairCount is 0 and distinguishes delete vs save (AI-055)', async () => {
      const writeTool: AgentRegisteredTool = {
        definition: { name: 'task.softDelete', description: '软删', parameters: { type: 'object', properties: { taskId: { type: 'string' } } } },
        riskTier: 'tier_b',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: 'deleted', data: {} }),
      };
      const registry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'soft-landing-fake-del',
        text: '已经帮你把任务移入回收站了。',
        toolCalls: [],
        finishReason: 'stop',
      }));

      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-ai055', input: '帮我把「旧任务」删掉', maxSteps: 1 }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([writeTool]), registry },
      );
      expect(res.replyText).toContain('【核验提示】');
      expect(res.replyText).toContain('删除');
    });

    it('preserves <ds_safety> inside fenced code blocks and strips long-attribute/whitespace tags outside fences (AI-056)', async () => {
      const { createProviderSafetyTagStreamFilter } = await import('./responseGuards');
      const filter = createProviderSafetyTagStreamFilter();
      const input = [
        '```xml',
        '<ds_safety>demo</ds_safety>',
        '```',
        '',
        '<ds_safety attr="' + 'x'.repeat(120) + '">secret' + ' '.repeat(80) + '</ds_safety' + ' '.repeat(60) + '>可见正文',
      ].join('\n');

      let out = '';
      for (let i = 0; i < input.length; i += 7) {
        out += filter.push(input.slice(i, i + 7));
      }
      out += filter.flush();
      expect(out).toContain('<ds_safety>demo</ds_safety>');
      expect(out).not.toContain('secret');
      expect(out).toContain('可见正文');
    });

    it('clears stale expectedContentHash and refreshes customOccToken during refreshPendingAgentRun (AI-002)', async () => {
      const sqliteDb = new Database(':memory:');
      ensureSchema(sqliteDb);
      try {
        const repo = createAgentPendingRunRepository(sqliteDb);
        repo.savePendingRun({
          runId: 'run-ai002',
          sessionId: 'sess-ai002',
          assistantMessageId: 'msg-ai002',
          stateJson: {
            inputContext: {
              sessionId: 'sess-ai002',
              assistantMessageId: 'msg-ai002',
              input: '更新笔记标签',
              nowIso: '2026-12-27T10:00:00.000Z',
              route: 'agent_loop',
              emotionLevel: 'neutral',
              circadianWindow: 'morning',
            },
            messagesBeforePausedTools: [],
            pausedAssistantMessage: { role: 'assistant', content: '', toolCalls: [] },
            alreadyExecutedToolMessages: [],
            pendingActions: [
              {
                toolCallId: 'call-meta',
                toolName: 'notes.meta_set',
                riskTier: 'tier_b',
                label: '更新标签',
                summary: '更新标签',
                args: { relativePath: 'a.md', tags: ['x'], expectedContentHash: 'stale-hash' },
                expectedVersions: [{ collection: 'notes', entityId: 'a.md', notePath: 'a.md', expectedContentHash: 'stale-hash' }],
                idempotencyKey: 'idem-meta',
                customOccToken: 'old-token',
              },
            ],
            step: 0,
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 1 },
          },
          expectedVersions: [{ collection: 'notes', entityId: 'a.md', notePath: 'a.md', expectedContentHash: 'stale-hash' }],
          idempotencyKey: 'idem-meta',
          status: 'awaiting_approval',
          expiresAt: '2026-12-28T10:00:00.000Z',
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T10:00:00.000Z',
        });

        const refreshed = await refreshPendingAgentRun(
          { runId: 'run-ai002', nowIso: '2026-12-27T10:05:00.000Z' },
          {
            pendingRunRepo: repo,
            refreshExpectedVersions: async () => [
              { collection: 'notes', entityId: 'a.md', notePath: 'a.md', expectedContentHash: null },
            ],
            refreshCustomOccToken: async () => 'new-token-sha256',
          },
        );
        expect(refreshed.ok).toBe(true);
        const draft = refreshed.pendingRun?.pendingActions[0];
        expect(draft?.customOccToken).toBe('new-token-sha256');
        expect('expectedContentHash' in (draft?.args ?? {})).toBe(false);
      } finally {
        sqliteDb.close();
      }
    });

    it('rolls back lastReasoning on reset, emits stagnation stream events, and checks incognito policy block strictly (AI-148)', async () => {
      const { hasActualPermissionOrPolicyBlock } = await import('./responseGuards');
      expect(
        hasActualPermissionOrPolicyBlock(
          [{ toolCallId: 't1', toolName: 'task.create', step: 0, riskTier: 'tier_a', status: 'blocked', argumentSummary: '{}', errorCode: 'invalid_args', errorMessage: 'bad', durationMs: 0 }],
          { incognito: true, replyText: '系统限制无法创建任务' },
        ),
      ).toBe(false);
      expect(
        hasActualPermissionOrPolicyBlock([], { incognito: true, replyText: '当前处于无痕模式，无法保存长期记忆。' }),
      ).toBe(true);

      const events: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      let callCount = 0;
      const readTool: AgentRegisteredTool = {
        definition: { name: 'records.query', description: '查询', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => ({ kind: 'ok', summary: 'ok', data: {} }),
      };
      const registry = createTestRegistry(async () => {
        callCount += 1;
        if (callCount <= 3) {
          return {
            surface: 'chat-completions',
            message: `dup-${callCount}`,
            text: '',
            toolCalls: [{ id: `dup-${callCount}`, name: 'records.query', argumentsRaw: '{}' }],
            finishReason: 'tool_calls',
          };
        }
        return {
          surface: 'chat-completions',
          message: 'final',
          text: '已整理结果。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });
      await runAgentLoop(
        createBaseInput({ runId: 'run-ai148-stag', input: '查询一下' }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([readTool]),
          registry,
          onStreamDelta: (_runId, ev) => events.push({ kind: ev.kind, payload: ev.payload }),
        },
      );
      expect(events.some((e) => e.kind === 'tool-call-start' && e.payload.includes('dup-3'))).toBe(true);
      expect(events.some((e) => e.kind === 'tool-call-result' && e.payload.includes('loop_stagnation'))).toBe(true);
    });
  });

  describe('Wave A reliability & error-handling regressions (A-LP-01..16)', () => {
    it('A-LP-01: marks mid-loop error as retryable:false and warns committed writes can be undone', async () => {
      const tierATool: AgentRegisteredTool = {
        definition: {
          name: 'water.log',
          description: '记录饮水',
          parameters: { type: 'object', properties: { amountMl: { type: 'number' } } },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({
          kind: 'ok',
          summary: '已记录 300ml',
          undoToken: 'undo-water-1',
          mutatedCollections: ['waterRecords'],
        }),
      };

      let step = 0;
      const registry = createTestRegistry(async () => {
        step += 1;
        if (step === 1) {
          return {
            surface: 'chat-completions',
            message: 'ok',
            text: '',
            toolCalls: [{ id: 'tc-w', name: 'water.log', argumentsRaw: '{"amountMl":300}' }],
            finishReason: 'tool_calls',
          };
        }
        throw new ProviderValidationHttpError(503, 'Service unavailable', 'chat-completions');
      });

      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-alp01', input: '帮我记喝水 300ml' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([tierATool]), registry },
      );

      expect(res.ok).toBe(false);
      expect(res.committedMutations).toBe(true);
      expect(res.error?.retryable).toBe(false);
      expect(res.error?.message).toContain('前序操作已生效');
      expect(res.error?.message).toContain('撤销');
      expect(res.toolTrace[0]?.undoToken).toBe('undo-water-1');
    });

    it('A-LP-02 & A-LP-14: retries once with deep compaction on 400 context overflow, and maps 408/413/402/internal errors accurately', async () => {
      const { normalizeProviderError } = await import('./runPreflight');
      const { ProviderStreamTruncatedError } = await import('../providers/structuredOutput');

      expect(normalizeProviderError(new ProviderStreamTruncatedError('chat-completions'))).toMatchObject({
        code: 'network',
        retryable: true,
        surface: 'chat-completions',
      });

      expect(normalizeProviderError(new ProviderValidationHttpError(408, 'Request timeout', 'chat-completions'))).toMatchObject({
        code: 'timeout',
        retryable: true,
      });
      expect(normalizeProviderError(new ProviderValidationHttpError(413, 'Payload too large', 'chat-completions'))).toMatchObject({
        code: 'payload-too-large',
        retryable: false,
      });
      expect(normalizeProviderError(new ProviderValidationHttpError(400, 'maximum context length exceeded', 'chat-completions'))).toMatchObject({
        code: 'context-length-exceeded',
        retryable: false,
      });
      expect(normalizeProviderError(new ProviderValidationHttpError(402, 'Insufficient balance', 'chat-completions'))).toMatchObject({
        code: 'insufficient-quota',
        retryable: false,
      });
      expect(normalizeProviderError(new TypeError('Cannot read properties of undefined'))).toMatchObject({
        code: 'internal-error',
        retryable: false,
      });
      expect(normalizeProviderError(new TypeError('fetch failed'))).toMatchObject({
        code: 'network',
        retryable: true,
      });

      const calls: AgentStepRequest[] = [];
      const registry = createTestRegistry(async (req) => {
        calls.push(req);
        if (calls.length === 1) {
          throw new ProviderValidationHttpError(400, 'This model maximum context length is 4096 tokens', 'chat-completions');
        }
        return {
          surface: 'chat-completions',
          message: 'recovered',
          text: '压缩后已完成回复。',
          toolCalls: [],
          finishReason: 'stop',
        };
      });

      const longHistory = Array.from({ length: 10 }, (_, idx) => ({
        role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `历史消息${idx}：${'复习记录内容'.repeat(200)}`,
      }));
      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-alp02-recover', input: '帮我总结一下刚才的记录', history: longHistory }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry },
      );

      expect(res.ok).toBe(true);
      expect(res.replyText).toBe('压缩后已完成回复。');
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(calls[1]!.messages).length).toBeLessThan(JSON.stringify(calls[0]!.messages).length);

      const alwaysOverflowRegistry = createTestRegistry(async () => {
        throw new ProviderValidationHttpError(400, 'maximum context length exceeded', 'chat-completions');
      });
      const failRes = await runAgentLoop(
        createBaseInput({ runId: 'run-alp02-fail', input: '总结', history: longHistory }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry: alwaysOverflowRegistry },
      );
      expect(failRes.ok).toBe(false);
      expect(failRes.error?.code).toBe('context-length-exceeded');
      expect(failRes.error?.message).toContain('对话内容或附件过长');
      expect(failRes.error?.retryable).toBe(false);
    });

    it('A-LP-03 & A-LP-10: rolls back awaiting_approval on resume init/tool transient failure and clears cancellation tombstone on resume', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      const { cancelAIRun } = await import('../runCancellation');
      try {
        let shouldTransientFail = true;
        const toolBus = createMockToolBus([CREATE_TASK_TOOL], async (call, ctx) => {
          if (ctx.approvedToolCallIds?.has(call.id) && shouldTransientFail) {
            return {
              kind: 'blocked',
              code: 'version_conflict',
              message: '数据刚刚被改动',
              recoverable: false,
            };
          }
          return CREATE_TASK_TOOL.execute(call.args, ctx);
        });
        const registry = createTestRegistry(async (req) => {
          if (req.messages.some((m) => m.role === 'tool')) {
            return { surface: 'responses', message: 'done', text: '任务已创建。', toolCalls: [], finishReason: 'stop' };
          }
          return {
            surface: 'responses',
            message: 'pause',
            text: '',
            toolCalls: [{ id: 'tc-alp03', name: 'create_task', argumentsRaw: '{"title":"恢复测试"}' }],
            finishReason: 'tool_calls',
          };
        });

        await runAgentLoop(
          createBaseInput({ runId: 'run-alp03', input: '创建任务' }),
          { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
        );

        // Simulate cancellation tombstone left from previous stop within 30s (A-LP-10)
        cancelAIRun('run-alp03');

        // 1. onResumeInit throws -> rollback awaiting_approval & return controlled error
        const initFail = await resumeAgentLoop(
          { runId: 'run-alp03', providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', nowIso: '2026-12-11T09:35:00+08:00' },
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            registry,
            onResumeInit: () => {
              throw new Error('init boom');
            },
          },
        );
        expect(initFail.ok).toBe(false);
        expect(initFail.error?.code).toBe('resume_init_failed');
        expect(pendingRunRepo.getPendingRun('run-alp03')?.status).toBe('awaiting_approval');

        // 2. Approved draft returns version_conflict with 0 writes -> rollback awaiting_approval
        const draftConflict = await resumeAgentLoop(
          { runId: 'run-alp03', providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', nowIso: '2026-12-11T09:36:00+08:00' },
          { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
        );
        expect(draftConflict.ok).toBe(false);
        expect(draftConflict.error?.code).toBe('version_conflict');
        expect(pendingRunRepo.getPendingRun('run-alp03')?.status).toBe('awaiting_approval');

        // 3. After clearing failure and setting tombstone again, resume succeeds (A-LP-10)
        cancelAIRun('run-alp03');
        shouldTransientFail = false;
        const okRes = await resumeAgentLoop(
          { runId: 'run-alp03', providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', nowIso: '2026-12-11T09:37:00+08:00' },
          { apiKey: 'sk-ok', toolBus, pendingRunRepo, registry },
        );
        expect(okRes.ok).toBe(true);
        expect(okRes.status).toBe('completed');
        expect(pendingRunRepo.getPendingRun('run-alp03')?.status).toBe('resumed');
      } finally {
        db.close();
      }
    });

    it('A-LP-04 & A-LP-06: handles corrupt state/expiresAt, closes invalid_checkpoint, returns error on refresh throw, and rechecks expiry after async refresh', async () => {
      const { db, pendingRunRepo } = createInMemoryPendingRepo();
      try {
        // Bad expiresAt is treated as expired (fail-closed)
        pendingRunRepo.savePendingRun({
          runId: 'run-bad-exp',
          sessionId: 's1',
          assistantMessageId: 'm1',
          stateJson: '{}',
          expiresAt: 'not-a-date',
        });
        const badExpRes = await refreshPendingAgentRun(
          { runId: 'run-bad-exp', nowIso: '2026-12-11T10:00:00.000Z' },
          { pendingRunRepo },
        );
        expect(badExpRes.ok).toBe(false);
        expect(badExpRes.status).toBe('expired');
        expect(pendingRunRepo.getPendingRun('run-bad-exp')?.status).toBe('expired');

        // Corrupted checkpoint closes the run on resume so card won't stay stuck
        pendingRunRepo.savePendingRun({
          runId: 'run-corrupt-cp',
          sessionId: 's1',
          assistantMessageId: 'm2',
          stateJson: JSON.stringify({
            inputContext: { sessionId: 's1', assistantMessageId: 'm2', input: 'hi' },
            messagesBeforePausedTools: [],
            pausedAssistantMessage: { role: 'assistant', content: '' },
            alreadyExecutedToolMessages: [],
            pendingActions: [{ bad: true }],
            step: 0,
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
          }),
          expiresAt: '2026-12-30T10:00:00.000Z',
        });
        const corruptResume = await resumeAgentLoop(
          { runId: 'run-corrupt-cp', providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', nowIso: '2026-12-11T10:00:00.000Z' },
          { apiKey: 'sk-ok', toolBus: createMockToolBus([]), pendingRunRepo },
        );
        expect(corruptResume.ok).toBe(false);
        expect(corruptResume.error?.code).toBe('invalid_checkpoint');
        expect(pendingRunRepo.getPendingRun('run-corrupt-cp')?.status).toBe('expired');

        // Valid run whose refresh throws returns status: 'error' instead of throwing
        pendingRunRepo.savePendingRun({
          runId: 'run-refresh-err',
          sessionId: 's1',
          assistantMessageId: 'm3',
          stateJson: {
            inputContext: { sessionId: 's1', assistantMessageId: 'm3', input: 'update', nowIso: '2026-12-11T09:00:00.000Z', route: 'agent_loop', emotionLevel: 'neutral', circadianWindow: 'morning' },
            messagesBeforePausedTools: [],
            pausedAssistantMessage: { role: 'assistant', content: '', toolCalls: [] },
            alreadyExecutedToolMessages: [],
            pendingActions: [{
              toolCallId: 'c1',
              toolName: 'create_task',
              riskTier: 'tier_b',
              label: '更新',
              summary: '更新',
              args: { title: 'a' },
              expectedVersions: [{ collection: 'tasks', entityId: 't1', expectedUpdatedAt: 'v1' }],
              idempotencyKey: 'idem-1',
            }],
            step: 0,
            toolTrace: [],
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 1 },
          },
          expiresAt: '2026-12-11T10:05:00.000Z',
          createdAt: '2026-12-11T09:00:00.000Z',
        });

        const errRefresh = await refreshPendingAgentRun(
          { runId: 'run-refresh-err', nowIso: '2026-12-11T10:00:00.000Z' },
          {
            pendingRunRepo,
            refreshExpectedVersions: async () => {
              throw new Error('SQLITE_BUSY: database is locked');
            },
          },
        );
        expect(errRefresh.ok).toBe(false);
        expect(errRefresh.status).toBe('error');
        expect(errRefresh.message).not.toContain('SQLITE_BUSY');

        // Clock advances past expiresAt during async refresh -> recheck detects expired
        let clockCall = 0;
        const expAfterAsync = await refreshPendingAgentRun(
          { runId: 'run-refresh-err' },
          {
            pendingRunRepo,
            now: () => {
              clockCall += 1;
              return clockCall === 1 ? '2026-12-11T10:00:00.000Z' : '2026-12-11T10:10:00.000Z';
            },
            refreshExpectedVersions: async (versions) => [...versions],
          },
        );
        expect(expAfterAsync.ok).toBe(false);
        expect(expAfterAsync.status).toBe('expired');
        expect(pendingRunRepo.getPendingRun('run-refresh-err')?.status).toBe('expired');
      } finally {
        db.close();
      }
    });

    it('A-LP-05: sanitizes checkpoint persist failure error and marks pending trace item failed/checkpoint_persist_failed', async () => {
      const tierATool: AgentRegisteredTool = {
        definition: { name: 'water.log', description: '水', parameters: { type: 'object', properties: {} } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async () => ({ kind: 'ok', summary: '已记水', undoToken: 'u-1', mutatedCollections: ['waterRecords'] }),
      };
      const brokenRepo = {
        savePendingRun: () => {
          throw new Error('SQLITE_BUSY: database is locked');
        },
        getPendingRun: () => null,
        listAwaitingRuns: () => [],
        transitionRunStatus: () => ({ ok: false, transitioned: false, reason: 'not_found' as const, run: null }),
        expireStaleRuns: () => 0,
        pruneTerminalRuns: () => 0,
        hasIdempotencyKey: () => false,
      };
      const registry = createTestRegistry(async () => ({
        surface: 'responses',
        message: 'pause',
        text: '',
        toolCalls: [
          { id: 'tc-a', name: 'water.log', argumentsRaw: '{}' },
          { id: 'tc-b', name: 'create_task', argumentsRaw: '{"title":"落盘失败"}' },
        ],
        finishReason: 'tool_calls',
      }));

      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-alp05', input: '记水并创建任务' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([tierATool, CREATE_TASK_TOOL]), pendingRunRepo: brokenRepo, registry },
      );

      expect(res.ok).toBe(false);
      expect(res.error?.code).toBe('checkpoint_persist_failed');
      expect(res.error?.message).not.toContain('SQLITE_BUSY');
      expect(res.error?.message).toContain('前序操作已生效');
      expect(res.error?.retryable).toBe(false);
      expect(res.committedMutations).toBe(true);
      expect(res.toolTrace.find((t) => t.toolCallId === 'tc-b')).toMatchObject({
        status: 'failed',
        errorCode: 'checkpoint_persist_failed',
      });
    });

    it('A-LP-08: labels non-empty finish_reason=length reply as length_truncated with continuation hint and guards explicit maxSteps on empty truncation', async () => {
      const nonEmptyTruncRegistry = createTestRegistry(async () => ({
        surface: 'chat-completions',
        message: 'partial',
        text: '这是上半段内容',
        toolCalls: [],
        finishReason: 'length',
      }));
      const nonEmptyRes = await runAgentLoop(
        createBaseInput({ runId: 'run-alp08-nonempty', input: '帮我分析一下本周任务' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry: nonEmptyTruncRegistry },
      );
      expect(nonEmptyRes.ok).toBe(true);
      expect(nonEmptyRes.replyText).toContain('这是上半段内容');
      expect(nonEmptyRes.replyText).toContain('继续');
      expect(nonEmptyRes.diagnostics?.fallbackSummaryReason).toBe('length_truncated');

      let emptyCalls = 0;
      const emptyTruncRegistry = createTestRegistry(async () => {
        emptyCalls += 1;
        return { surface: 'chat-completions', message: 'empty', text: '', toolCalls: [], finishReason: 'length' };
      });
      const emptyExplicitRes = await runAgentLoop(
        createBaseInput({ runId: 'run-alp08-explicit', input: '分析本周任务', maxSteps: 1 }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([]), registry: emptyTruncRegistry },
      );
      expect(emptyCalls).toBe(1);
      expect(emptyExplicitRes.diagnostics?.fallbackSummaryReason).toBe('length_truncated');
    });

    it('A-LP-09: redacts credentials/paths and strips stack traces in tool errors sent to model and fallback summaries', async () => {
      const { buildFallbackSummary } = await import('./toolMessageFormatting');
      const leakyTool: AgentRegisteredTool = {
        definition: { name: 'notes.sync', description: '同步', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          throw new Error('Failed with sk-secret123456789 at C:\\Users\\alice\\note.md\n    at doSync (E:\\app\\sync.ts:42:9)');
        },
      };

      const seenRequests: AgentStepRequest[] = [];
      let call = 0;
      const registry = createTestRegistry(async (req) => {
        seenRequests.push(req);
        call += 1;
        if (call === 1) {
          return {
            surface: 'chat-completions',
            message: 'call',
            text: '',
            toolCalls: [{ id: 'tc-leak', name: 'notes.sync', argumentsRaw: '{}' }],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', message: 'done', text: '处理完成', toolCalls: [], finishReason: 'stop' };
      });

      await runAgentLoop(
        createBaseInput({ runId: 'run-alp09', input: '同步笔记' }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([leakyTool]), registry },
      );
      const toolMsg = seenRequests[1]!.messages.find((m) => m.role === 'tool') as Extract<AgentMessage, { role: 'tool' }>;
      expect(toolMsg.content).not.toContain('sk-secret123456789');
      expect(toolMsg.content).not.toContain('C:\\\\Users\\\\alice');
      expect(toolMsg.content).not.toContain('doSync');

      const fallback = buildFallbackSummary(
        [{
          toolCallId: 't1',
          toolName: 'notes.read',
          step: 0,
          riskTier: 'read',
          status: 'succeeded',
          argumentSummary: '{}',
          resultSummary: '已读取 C:\\Users\\alice\\secret.md 含 Bearer abcdefghijkl1234',
          durationMs: 1,
        }],
        'step_limit',
      );
      expect(fallback).not.toContain('C:\\Users\\alice');
      expect(fallback).not.toContain('abcdefghijkl1234');
      expect(fallback).toContain('[本地路径]');
    });

    it('A-LP-11: clears repairAttemptsByTool on success and records unexpected_needs_approval in approvalOutcomeLines', async () => {
      const { executeApprovedPendingDrafts } = await import('./toolExecutor');
      let attempt = 0;
      const flakyTool: AgentRegisteredTool = {
        definition: { name: 'task.create', description: '创建', parameters: { type: 'object', properties: { title: { type: 'string' } } } },
        riskTier: 'tier_a',
        readOnly: false,
        execute: async (args) => {
          attempt += 1;
          if (attempt % 2 === 1) {
            return { kind: 'blocked', code: 'invalid_args', message: 'bad title', recoverable: true };
          }
          return { kind: 'ok', summary: `created ${String(args.title)}`, mutatedCollections: ['tasks'] };
        },
      };
      // 4 batches: fail -> succeed (reset!) -> fail -> succeed; would have triggered forceFinalAnswer if not cleared
      let step = 0;
      const registry = createTestRegistry(async () => {
        step += 1;
        if (step <= 4) {
          return {
            surface: 'chat-completions',
            message: `s${step}`,
            text: '',
            toolCalls: [{ id: `tc-${step}`, name: 'task.create', argumentsRaw: JSON.stringify({ title: `T${step}` }) }],
            finishReason: 'tool_calls',
          };
        }
        return { surface: 'chat-completions', message: 'done', text: '全部完成', toolCalls: [], finishReason: 'stop' };
      });
      const res = await runAgentLoop(
        createBaseInput({ runId: 'run-alp11', input: '创建两个任务', maxSteps: 8 }),
        { apiKey: 'sk-ok', toolBus: createMockToolBus([flakyTool]), registry },
      );
      expect(res.ok).toBe(true);
      expect(res.toolTrace.filter((t) => t.status === 'succeeded')).toHaveLength(2);
      expect(res.toolTrace.some((t) => t.errorCode === 'loop_stopped')).toBe(false);

      const unexpBus = createMockToolBus([CREATE_TASK_TOOL], async () => ({
        kind: 'needs_approval',
        draft: {
          toolCallId: 'c-unexp',
          toolName: 'create_task',
          riskTier: 'tier_b',
          label: '创建',
          summary: '创建',
          args: { title: 'x' },
          expectedVersions: [],
          idempotencyKey: 'k-unexp',
        },
      }));
      const draftRes = await executeApprovedPendingDrafts({
        pendingActions: [{
          toolCallId: 'c-unexp',
          toolName: 'create_task',
          riskTier: 'tier_b',
          label: '创建',
          summary: '创建',
          args: { title: 'x' },
          expectedVersions: [],
          idempotencyKey: 'k-unexp',
        }],
        approvedSet: new Set(['c-unexp']),
        modifiedArgsByToolCallId: undefined,
        step: 0,
        resumeToolCtx: { runId: 'r', sessionId: 's', nowIso: '2026-12-11T10:00:00.000Z' },
        workingTrace: [],
        deps: { apiKey: 'sk-ok', toolBus: unexpBus },
        effectiveSignal: undefined,
        emitDelta: () => {},
      });
      expect(draftRes.approvalOutcomeLines.some((line) => line.startsWith('- 已批准但被拦截：'))).toBe(true);
    });

    it('A-LP-12: rejects circular/BigInt modifiedArgs, locks expanded nested identity keys, and safely summarizes circular args', async () => {
      const { hasForbiddenIdentityArgModification, isPlainJsonSerializable } = await import('./checkpointState');
      const { summarizeArgsText } = await import('./toolMessageFormatting');

      const circular: Record<string, unknown> = { title: 'ok' };
      circular.self = circular;
      expect(isPlainJsonSerializable(circular)).toBe(false);
      expect(isPlainJsonSerializable({ count: BigInt(10) })).toBe(false);
      expect(() => summarizeArgsText(circular)).not.toThrow();

      const batchDraft: AgentPendingActionDraft = {
        toolCallId: 'c-batch',
        toolName: 'batch.update',
        riskTier: 'tier_b',
        label: '批量更新',
        summary: '批量更新',
        args: {
          items: [
            { habitId: 'h1', courseId: 'c1', exceptionId: 'e1', semesterId: 'sem1', countdownId: 'cd1', letterId: 'l1', memoryId: 'm1', intakeId: 'in1', trashId: 'tr1', fieldKey: 'f1', sourcePath: 'a.md', targetPath: 'b.md', title: '旧' },
          ],
        },
        expectedVersions: [],
        idempotencyKey: 'k-batch',
      };
      expect(hasForbiddenIdentityArgModification(batchDraft, circular)).toBe(true);
      expect(hasForbiddenIdentityArgModification(batchDraft, { items: [{ ...((batchDraft.args.items as Record<string, unknown>[])[0]), title: '新' }] })).toBe(false);
      for (const idKey of ['habitId', 'courseId', 'exceptionId', 'semesterId', 'countdownId', 'letterId', 'memoryId', 'intakeId', 'trashId', 'fieldKey', 'sourcePath', 'targetPath']) {
        const tampered = { ...((batchDraft.args.items as Record<string, unknown>[])[0]), [idKey]: 'tampered' };
        expect(hasForbiddenIdentityArgModification(batchDraft, { items: [tampered] }), idKey).toBe(true);
      }
    });

    it('A-LP-16: preserves inline backtick <ds_safety>, passes fast_path cancel usage, summarizes maxSteps=1 tool trace, and avoids double-executing duplicate failed reads', async () => {
      const { createProviderSafetyTagStreamFilter } = await import('./responseGuards');
      const filter = createProviderSafetyTagStreamFilter();
      const input = '示例 `<code><ds_safety>x</ds_safety></code>` 正文<ds_safety>hidden</ds_safety>完成';
      let out = '';
      for (let i = 0; i < input.length; i += 3) {
        out += filter.push(input.slice(i, i + 3));
      }
      out += filter.flush();
      expect(out).toContain('`<ds_safety>x</ds_safety>`'.replace('<ds_safety>', '<code><ds_safety>').replace('</ds_safety>', '</ds_safety></code>'));
      expect(out).not.toContain('hidden');
      expect(out).toContain('完成');

      // Duplicate failing reads in same batch execute only once and do not double-count failures
      let readCalls = 0;
      const failRead: AgentRegisteredTool = {
        definition: { name: 'notes.read', description: '读', parameters: { type: 'object', properties: { p: { type: 'string' } } } },
        riskTier: 'read',
        readOnly: true,
        execute: async () => {
          readCalls += 1;
          return { kind: 'blocked', code: 'error', message: '读取失败', recoverable: false };
        },
      };
      const stepRes = await runAgentLoop(
        createBaseInput({ runId: 'run-alp16-dup', input: '读取笔记', maxSteps: 1 }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([failRead]),
          registry: createTestRegistry(async () => ({
            surface: 'chat-completions',
            message: 'dup-fail',
            text: '我先帮你读取一下',
            toolCalls: [
              { id: 'r1', name: 'notes.read', argumentsRaw: '{"p":"a.md"}' },
              { id: 'r2', name: 'notes.read', argumentsRaw: '{"p":"a.md"}' },
            ],
            finishReason: 'tool_calls',
          })),
        },
      );
      expect(readCalls).toBe(1);
      expect(stepRes.toolTrace).toHaveLength(2);
      expect(stepRes.replyText).toContain('未能完成项');

      // executeFastPathStep passes local usageSummary when cancelled after retry 1
      const fastCancelController = new AbortController();
      let fastCalls = 0;
      const fastCancelRes = await runAgentLoop(
        createBaseInput({ runId: 'run-alp16-fast-cancel', input: '你好' }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([]),
          signal: fastCancelController.signal,
          registry: createTestRegistry(async () => {
            fastCalls += 1;
            if (fastCalls === 1) {
              return {
                surface: 'chat-completions',
                message: 'empty-len',
                text: '',
                toolCalls: [],
                finishReason: 'length',
                usage: { promptTokens: 42, completionTokens: 18 },
              };
            }
            fastCancelController.abort();
            return {
              surface: 'chat-completions',
              message: 'aborted-after-return',
              text: 'late',
              toolCalls: [],
              finishReason: 'stop',
              usage: { promptTokens: 10, completionTokens: 5 },
            };
          }),
        },
      );
      expect(fastCancelRes.status).toBe('cancelled');
      expect(fastCancelRes.usageSummary.promptTokens).toBe(42);
      expect(fastCancelRes.usageSummary.completionTokens).toBe(18);
      expect(fastCancelRes.usageSummary.steps).toBe(1);
    });

    it('preserves committed undoTokens on resume catch, carries baseDurationMs on second pause, and merges fast-path length-truncation repair prompt', async () => {
      // 1. Fast-path length truncation retry merges repair prompt into trailing user message (no adjacent user roles)
      const fastCapturedMessages: AgentMessage[][] = [];
      let fastCall = 0;
      const fastMergeRes = await runAgentLoop(
        createBaseInput({ runId: 'run-fast-len-merge', input: '你好' }),
        {
          apiKey: 'sk-ok',
          toolBus: createMockToolBus([]),
          registry: createTestRegistry(async (req) => {
            fastCapturedMessages.push(req.messages);
            fastCall += 1;
            if (fastCall === 1) {
              return {
                surface: 'chat-completions',
                message: 'empty-len',
                text: '',
                toolCalls: [],
                finishReason: 'length',
              };
            }
            return {
              surface: 'chat-completions',
              message: 'ok',
              text: '你好，我在的！',
              toolCalls: [],
              finishReason: 'stop',
            };
          }),
        },
      );
      expect(fastMergeRes.ok).toBe(true);
      expect(fastCapturedMessages).toHaveLength(2);
      const retryMessages = fastCapturedMessages[1]!;
      for (let i = 1; i < retryMessages.length; i += 1) {
        expect(retryMessages[i - 1]!.role === 'user' && retryMessages[i]!.role === 'user').toBe(false);
      }

      // 2. Resume catch after committed Tier B write preserves workingTrace with undoToken
      const db = new Database(':memory:');
      ensureSchema(db);
      const pendingRunRepo = createAgentPendingRunRepository(db);
      try {
        const toolBus = createMockToolBus([CREATE_TASK_TOOL]);
        const pause1 = await runAgentLoop(
          createBaseInput({ runId: 'run-resume-catch-undo', input: '帮我新建一个复习任务' }),
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            getSerializableExtraToolDomains: () => ['notes'],
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'call',
              text: '',
              toolCalls: [{ id: 'tc-commit-1', name: 'create_task', argumentsRaw: '{"title":"整理高数笔记"}' }],
              finishReason: 'tool_calls',
            })),
          },
        );
        expect(pause1.status).toBe('awaiting_approval');

        const crashedResume = await resumeAgentLoop(
          {
            runId: 'run-resume-catch-undo',
            approvedToolCallIds: ['tc-commit-1'],
            providerPreset: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
            nowIso: '2026-12-11T09:31:00+08:00',
          },
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            restoreExtraToolDomains: () => {
              throw new Error('extra domain restore failed');
            },
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'unreachable',
              text: '',
              toolCalls: [],
              finishReason: 'stop',
            })),
          },
        );
        expect(crashedResume.ok).toBe(false);
        expect(crashedResume.committedMutations).toBe(true);
        expect(crashedResume.toolTrace).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              toolCallId: 'tc-commit-1',
              status: 'succeeded',
              undoToken: 'undo_tc-commit-1',
            }),
          ]),
        );

        // 3. Second Tier B pause preserves baseDurationMs in saved checkpoint usageSummary
        const pauseFirst = await runAgentLoop(
          createBaseInput({ runId: 'run-second-pause-dur', input: '帮我连续新建两个任务' }),
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'call-1',
              text: '',
              toolCalls: [{ id: 'tc-p1', name: 'create_task', argumentsRaw: '{"title":"任务一"}' }],
              finishReason: 'tool_calls',
            })),
          },
        );
        expect(pauseFirst.status).toBe('awaiting_approval');

        const storedFirst = pendingRunRepo.getPendingRun('run-second-pause-dur')!;
        const parsedFirst = JSON.parse(storedFirst.stateJson) as { usageSummary: { durationMs: number } };
        parsedFirst.usageSummary.durationMs = 5000;
        pendingRunRepo.savePendingRun({
          ...storedFirst,
          stateJson: JSON.stringify(parsedFirst),
        });

        const pauseSecond = await resumeAgentLoop(
          {
            runId: 'run-second-pause-dur',
            approvedToolCallIds: ['tc-p1'],
            providerPreset: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
            nowIso: '2026-12-11T09:31:00+08:00',
          },
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'call-2',
              text: '',
              toolCalls: [{ id: 'tc-p2', name: 'create_task', argumentsRaw: '{"title":"任务二"}' }],
              finishReason: 'tool_calls',
            })),
          },
        );
        expect(pauseSecond.status).toBe('awaiting_approval');
        const storedSecond = pendingRunRepo.getPendingRun('run-second-pause-dur')!;
        const parsedSecond = JSON.parse(storedSecond.stateJson) as { usageSummary: { durationMs: number } };
        expect(parsedSecond.usageSummary.durationMs).toBeGreaterThanOrEqual(5000);
      } finally {
        db.close();
      }
    });

    it('preserves committedMutations and undoToken when a multi-draft resume batch throws after draft #1 commits', async () => {
      const db = new Database(':memory:');
      ensureSchema(db);
      const pendingRunRepo = createAgentPendingRunRepository(db);
      try {
        const toolBus = createMockToolBus([CREATE_TASK_TOOL]);
        const paused = await runAgentLoop(
          createBaseInput({ runId: 'run-partial-batch-throw', input: '帮我新建两条待办' }),
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'two-calls',
              text: '',
              toolCalls: [
                { id: 'tc-batch-1', name: 'create_task', argumentsRaw: '{"title":"待办一"}' },
                { id: 'tc-batch-2', name: 'create_task', argumentsRaw: '{"title":"待办二"}' },
              ],
              finishReason: 'tool_calls',
            })),
          },
        );
        expect(paused.status).toBe('awaiting_approval');

        const throwingModifiedArgs: Record<string, Record<string, unknown>> = {};
        let getterReadCount = 0;
        Object.defineProperty(throwingModifiedArgs, 'tc-batch-2', {
          enumerable: true,
          get() {
            getterReadCount += 1;
            // 第 1 次读取来自 isPlainJsonSerializable，第 2 次来自 hasForbiddenIdentityArgModification，
            // 第 3 次发生在 tc-batch-1 提交后批内执行 tc-batch-2 时
            if (getterReadCount > 2) {
              throw new Error('unexpected mid-batch failure');
            }
            return {};
          },
        });

        const res = await resumeAgentLoop(
          {
            runId: 'run-partial-batch-throw',
            approvedToolCallIds: ['tc-batch-1', 'tc-batch-2'],
            modifiedArgsByToolCallId: throwingModifiedArgs,
            providerPreset: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
            nowIso: '2026-12-11T09:35:00+08:00',
          },
          {
            apiKey: 'sk-ok',
            toolBus,
            pendingRunRepo,
            registry: createTestRegistry(async () => ({
              surface: 'chat-completions',
              message: 'unreachable',
              text: '',
              toolCalls: [],
              finishReason: 'stop',
            })),
          },
        );

        expect(res.ok).toBe(false);
        expect(res.committedMutations).toBe(true);
        expect(res.toolTrace).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              toolCallId: 'tc-batch-1',
              status: 'succeeded',
              undoToken: 'undo_tc-batch-1',
            }),
          ]),
        );
        expect(pendingRunRepo.getPendingRun('run-partial-batch-throw')?.status).not.toBe('awaiting_approval');
      } finally {
        db.close();
      }
    });

    it('guards responseGuards write/delete detection against 特别/别忘/不要放香菜, strips stray </ds_safety> and cross-chunk blank-line backticks, and preserves extraContent on split settings calls', async () => {
      const { createProviderSafetyTagStreamFilter, hasExplicitDeleteRequest } = await import('./responseGuards');
      const { normalizeBatchToolCalls } = await import('./toolMessageFormatting');

      expect(hasExplicitWriteRequest('帮我记一下今天特别累')).toBe(true);
      expect(hasExplicitDeleteRequest('帮我把昨天特别重要的笔记删掉')).toBe(true);
      expect(hasExplicitWriteRequest('帮我新建一个待办提醒我明天别忘带伞')).toBe(true);
      expect(hasExplicitWriteRequest('帮我记住我不吃辣不要放香菜')).toBe(true);
      expect(hasExplicitWriteRequest('帮我建一个不存在的笔记')).toBe(true);
      expect(hasExplicitWriteRequest('帮我创建一个不动产清单任务')).toBe(true);
      expect(hasExplicitWriteRequest('帮我修改这个不清不楚的标题')).toBe(true);
      expect(hasExplicitWriteRequest('帮我记一下看不清的地方')).toBe(true);
      expect(hasExplicitWriteRequest('帮我记录一下不建议喝咖啡')).toBe(true);
      expect(hasExplicitWriteRequest('帮我修改级别记录')).toBe(true);
      expect(hasExplicitWriteRequest('帮我保存性别记录')).toBe(true);
      expect(hasExplicitWriteRequest('帮我修改识别记录')).toBe(true);
      expect(hasExplicitWriteRequest('先别保存，我再想想')).toBe(false);
      expect(hasExplicitDeleteRequest('千万别把昨晚 23:30-00:00 那段删掉')).toBe(false);
      expect(hasExplicitDeleteRequest('那就先不删了')).toBe(false);

      const streamSamples: Array<[string, string]> = [
        ['正常回答</ds_safety>继续', '正常回答继续'],
        ['`unclosed\n\n<ds_safety>hidden</ds_safety>visible', '`unclosed\n\nvisible'],
        ['`unclosed\r\n\r\n<ds_safety>hidden</ds_safety>visible', '`unclosed\r\n\r\nvisible'],
      ];
      for (const [sample, expected] of streamSamples) {
        const filter = createProviderSafetyTagStreamFilter();
        let out = '';
        for (const ch of sample) {
          out += filter.push(ch);
        }
        out += filter.flush();
        expect(out).toBe(expected);
      }

      const splitCalls = normalizeBatchToolCalls(
        [
          {
            id: 'call-mixed',
            name: 'settings.update_public',
            argumentsRaw: JSON.stringify({
              patch: {
                interface: { colorModePref: 'dark' },
                ai: { allowWellnessWrites: false },
              },
            }),
            extraContent: { google: { thought_signature: 'sig-123' } },
          },
        ],
        [],
        0,
      );
      expect(splitCalls).toHaveLength(2);
      expect(splitCalls[0]?.extraContent).toEqual({ google: { thought_signature: 'sig-123' } });
      expect(splitCalls[1]?.extraContent).toEqual({ google: { thought_signature: 'sig-123' } });
    });

    it('rejects array modifiedArgs in hasForbiddenIdentityArgModification and bumps maxTokens after length-truncated tool call parseError', async () => {
      const { hasForbiddenIdentityArgModification } = await import('./checkpointState');
      const { THINKING_AGENT_STEP_MAX_TOKENS } = await import('../providers/openaiCompatible');

      // 1. Array modifiedArgs must be rejected (never silently allowed past identity guard)
      const sampleDraft: AgentPendingActionDraft = {
        toolCallId: 'tc-id-guard',
        toolName: 'task.updateFields',
        label: '修改任务',
        summary: '修改任务标题',
        riskTier: 'tier_b',
        args: { taskId: 't-1', title: '原标题' },
        expectedVersions: [{ collection: 'tasks', entityId: 't-1', expectedUpdatedAt: '2026-12-11T09:00:00.000Z' }],
        idempotencyKey: 'idem-id-guard',
      };
      expect(
        hasForbiddenIdentityArgModification(
          sampleDraft,
          ['t-2'] as unknown as Record<string, unknown>,
        ),
      ).toBe(true);
      expect(
        hasForbiddenIdentityArgModification(
          sampleDraft,
          { taskId: 't-1', title: '新标题' },
        ),
      ).toBe(false);

      // 2. Length-truncated tool call with parseError bumps step maxTokens on the repair retry
      const seenMaxTokens: Array<number | undefined> = [];
      let callCount = 0;
      const toolBus = createMockToolBus([
        {
          definition: Object.freeze({
            name: 'notes.create_note',
            description: '创建笔记',
            parameters: {
              type: 'object',
              properties: {
                relativePath: { type: 'string' },
                content: { type: 'string' },
              },
              required: ['relativePath', 'content'],
            },
          }),
          riskTier: 'tier_a',
          readOnly: false,
          execute: async () => ({
            kind: 'ok',
            data: { created: true },
            summary: '已创建笔记',
          }),
        },
      ]);

      const res = await runAgentLoop(
        {
          runId: 'run-trunc-bump',
          sessionId: 'sess-trunc-bump',
          assistantMessageId: 'asst-trunc-bump',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          input: '帮我新建一份笔记 a.md',
          nowIso: '2026-12-11T10:00:00.000Z',
        },
        {
          apiKey: 'sk-ok',
          toolBus,
          registry: createTestRegistry(async (req) => {
            seenMaxTokens.push(req.maxTokens);
            callCount += 1;
            if (callCount === 1) {
              return {
                surface: 'chat-completions',
                message: 'ok',
                text: '',
                finishReason: 'length',
                toolCalls: [
                  {
                    id: 'tc-trunc-1',
                    name: 'notes.create_note',
                    argumentsRaw: '{"relativePath":"a.md","content":"半截内容',
                    parseError: 'Unexpected end of JSON input',
                  },
                ],
              };
            }
            if (callCount === 2) {
              return {
                surface: 'chat-completions',
                message: 'ok',
                text: '',
                finishReason: 'tool_calls',
                toolCalls: [
                  {
                    id: 'tc-trunc-2',
                    name: 'notes.create_note',
                    argumentsRaw: '{"relativePath":"a.md","content":"完整内容"}',
                    argumentsParsed: { relativePath: 'a.md', content: '完整内容' },
                  },
                ],
              };
            }
            return {
              surface: 'chat-completions',
              message: 'ok',
              text: '已为你新建笔记 a.md。',
              finishReason: 'stop',
              toolCalls: [],
            };
          }),
        },
      );

      expect(res.ok).toBe(true);
      expect(seenMaxTokens.length).toBeGreaterThanOrEqual(2);
      expect(seenMaxTokens[1]).toBeGreaterThanOrEqual(THINKING_AGENT_STEP_MAX_TOKENS);
    });

    it('STR-03 & STR-04: forwards orphan </think> monologue to reasoning-delta and emits fallback reasoning even after body text streamed', async () => {
      const toolBus = createMockToolBus([LIST_TASKS_TOOL]);
      const orphanEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      const orphanRes = await runAgentLoop(
        createBaseInput({ input: '帮我查一下今天任务' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          onStreamDelta: (_runId, event) => orphanEvents.push({ kind: event.kind, payload: event.payload }),
          registry: createTestRegistry(async (req) => {
            req.onDelta?.onTextDelta?.('先核对一下记录');
            req.onDelta?.onOrphanThinkClose?.();
            req.onDelta?.onTextDelta?.('最终答复。');
            return {
              surface: 'chat-completions',
              message: 'ok',
              text: '最终答复。',
              finishReason: 'stop',
              toolCalls: [],
            };
          }),
        },
      );
      expect(orphanRes.ok).toBe(true);
      expect(orphanRes.replyText).toBe('最终答复。');
      expect(orphanRes.reasoning).toBe('先核对一下记录');
      expect(orphanEvents.some((e) => e.kind === 'reasoning-delta' && e.payload === '先核对一下记录')).toBe(true);
      expect(orphanEvents.some((e) => e.kind === 'replace-final-reply' && e.payload === '')).toBe(true);

      const fallbackEvents: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
      const fallbackRes = await runAgentLoop(
        createBaseInput({ input: '你好' }),
        {
          apiKey: 'sk-ok',
          toolBus,
          onStreamDelta: (_runId, event) => fallbackEvents.push({ kind: event.kind, payload: event.payload }),
          registry: createTestRegistry(async (req) => {
            req.onDelta?.onTextDelta?.('你好呀');
            return {
              surface: 'chat-completions',
              message: 'ok',
              text: '你好呀',
              reasoning: '尾包补回的非流式思考内容',
              finishReason: 'stop',
              toolCalls: [],
            };
          }),
        },
      );
      expect(fallbackRes.ok).toBe(true);
      expect(fallbackEvents.some((e) => e.kind === 'reasoning-delta' && e.payload === '尾包补回的非流式思考内容')).toBe(true);
    });
  });
});
