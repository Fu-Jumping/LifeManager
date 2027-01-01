// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import type { AgentStepRequest, AgentStepSuccess } from '../agentToolTypes';
import { type AIProviderRegistry } from '../providerRegistry';
import { createAgentToolRegistry } from './toolRegistry';
import { ASK_CLARIFICATION_TOOL_NAME, createClarificationTools } from './clarificationTools';
import { runAgentLoop } from '../agent/agentLoop';
import { ensureSchema } from '../../storage/schema';
import { createAgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import { createAIAgentService } from '../agentRuntimeService';
import { cancelAIRun } from '../runCancellation';
import { CORE_LLM_TOOL_NAMES } from './toolCatalogTiers';
import type { AIStreamDeltaKind } from '../streamBridge';

const createMockRegistry = (
  handler: (req: AgentStepRequest) => Promise<AgentStepSuccess>,
): AIProviderRegistry => ({
  get: () => ({
    kind: 'openai-compatible',
    listModels: async () => [],
    validateConnection: async () => ({ surface: 'responses', message: 'ok' }),
    parseInput: async () => ({ surface: 'responses', message: 'ok', rawResult: {} }),
    runChat: async () => ({ surface: 'responses', message: 'ok', text: 'ok' }),
    runAgentStep: handler,
  }),
});

describe('ui.ask_clarification & clarification/supersede backend flows', () => {
  it('registers ui.ask_clarification as internalOnly read-only meta tool excluded from external MCP listings', () => {
    const bus = createAgentToolRegistry(createClarificationTools());
    const tool = bus.getTool(ASK_CLARIFICATION_TOOL_NAME);
    expect(tool).toBeDefined();
    expect(tool?.internalOnly).toBe(true);
    expect(tool?.readOnly).toBe(true);
    expect(tool?.riskTier).toBe('read');
    expect(tool?.operation).toBe('read');
    expect(CORE_LLM_TOOL_NAMES.has(ASK_CLARIFICATION_TOOL_NAME)).toBe(true);

    expect(bus.listDefinitions().map((d) => d.name)).toEqual([ASK_CLARIFICATION_TOOL_NAME]);
    expect(bus.listDefinitions(undefined, { excludeInternal: true })).toEqual([]);
  });

  it('validates question, options, ids, actionKind, selectionMode, and allowFreeform cleanly', async () => {
    const bus = createAgentToolRegistry(createClarificationTools());
    const ctx = {
      runId: 'run-clarify-1',
      sessionId: 'sess-1',
      nowIso: '2027-01-01T10:00:00.000Z',
      userInput: '帮我删掉高数作业',
    };

    const emptyQuestion = await bus.executeToolCall(
      { id: 'c1', name: ASK_CLARIFICATION_TOOL_NAME, args: { question: '   ', options: [{ label: '选项1' }] } },
      ctx,
    );
    expect(emptyQuestion.kind).toBe('blocked');

    const tooManyOptions = await bus.executeToolCall(
      {
        id: 'c2',
        name: ASK_CLARIFICATION_TOOL_NAME,
        args: {
          question: '选哪一个？',
          options: Array.from({ length: 7 }, (_, i) => ({ label: `项${i}` })),
        },
      },
      ctx,
    );
    expect(tooManyOptions.kind).toBe('blocked');

    const badActionKind = await bus.executeToolCall(
      {
        id: 'c3',
        name: ASK_CLARIFICATION_TOOL_NAME,
        args: {
          question: '选哪一个？',
          options: [{ label: '取消', actionKind: 'invalid-action' }],
        },
      },
      ctx,
    );
    expect(badActionKind.kind).toBe('blocked');

    const okOutcome = await bus.executeToolCall(
      {
        id: 'c4',
        name: ASK_CLARIFICATION_TOOL_NAME,
        args: {
          question: '找到两条重名任务，你要删除哪一条？',
          options: [
            { id: 'dup', label: '高数作业（昨天截止）', contextAppend: 'id=task-1' },
            { id: 'dup', label: '高数作业（本周五截止）', actionKind: 'send' },
            { label: '我再补充具体时间', actionKind: 'focus-input' },
            { label: '暂不删除', actionKind: 'cancel-local' },
          ],
        },
      },
      ctx,
    );

    expect(okOutcome.kind).toBe('clarify');
    if (okOutcome.kind === 'clarify') {
      expect(okOutcome.prompt).toBe('找到两条重名任务，你要删除哪一条？');
      expect(okOutcome.question.id).toBe('clarify_run-clarify-1_c4');
      expect(okOutcome.question.selectionMode).toBe('single');
      expect(okOutcome.question.allowFreeform).toBe(true);
      expect(okOutcome.question.options).toEqual([
        { id: 'dup', label: '高数作业（昨天截止）', contextAppend: 'id=task-1', actionKind: 'send' },
        { id: 'dup_2', label: '高数作业（本周五截止）', actionKind: 'send' },
        { id: 'opt_3', label: '我再补充具体时间', actionKind: 'focus-input' },
        { id: 'opt_4', label: '暂不删除', actionKind: 'cancel-local' },
      ]);
    }
  });

  it('ends runAgentLoop immediately with clarify_required on ui.ask_clarification without extra LLM round or sibling writes', async () => {
    const writeSpy = vi.fn(async () => ({
      kind: 'ok' as const,
      data: { id: 't-new' },
      summary: '已创建任务',
    }));
    const bus = createAgentToolRegistry([
      ...createClarificationTools(),
      {
        definition: {
          name: 'task.create',
          description: 'create task',
          parameters: { type: 'object', properties: { title: { type: 'string' } } },
        },
        riskTier: 'tier_a',
        readOnly: false,
        execute: writeSpy,
      },
    ]);

    const stepSpy = vi.fn(async () => ({
      surface: 'chat-completions' as const,
      message: 'ask',
      text: '先跟你确认一下：',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'tc-clarify-1',
          name: ASK_CLARIFICATION_TOOL_NAME,
          argumentsRaw: '',
          argumentsParsed: {
            question: '你喝了多少毫升水？',
            options: [
              { id: '200', label: '200ml（小杯）' },
              { id: '350', label: '350ml（常规杯）' },
              { id: 'custom', label: '我手动输入', actionKind: 'focus-input' },
            ],
          },
        },
        {
          id: 'tc-write-after',
          name: 'task.create',
          argumentsRaw: '{"title":"不应提前执行"}',
          argumentsParsed: { title: '不应提前执行' },
        },
      ],
    }));

    const events: Array<{ kind: AIStreamDeltaKind; payload: string }> = [];
    const res = await runAgentLoop(
      {
        runId: 'run-clarify-loop',
        sessionId: 'sess-loop',
        assistantMessageId: 'msg-loop',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我记一下喝水了',
        history: [{ role: 'user', content: '你好' }, { role: 'assistant', content: '你好！' }],
      },
      {
        apiKey: 'sk-test',
        toolBus: bus,
        registry: createMockRegistry(stepSpy),
        onStreamDelta: (_runId, event) => events.push({ kind: event.kind, payload: event.payload }),
      },
    );

    expect(stepSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy).not.toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.status).toBe('clarify_required');
    expect(res.clarificationPrompt?.question).toBe('你喝了多少毫升水？');
    expect(res.clarificationPrompt?.options).toEqual(['200ml（小杯）', '350ml（常规杯）', '我手动输入']);
    expect(res.clarificationQuestion?.options[2]?.actionKind).toBe('focus-input');
    expect(res.pendingActions).toBeUndefined();
    expect(events.some((e) => e.kind === 'done')).toBe(true);
  });

  it('attaches structured clarificationQuestion with actionKinds on Tier 0 clarify_first templates', async () => {
    const bus = createAgentToolRegistry(createClarificationTools());
    const stepSpy = vi.fn();

    const deleteRes = await runAgentLoop(
      {
        runId: 'run-t0-del',
        sessionId: 'sess-t0',
        assistantMessageId: 'msg-t0',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '把那个任务删掉',
      },
      { apiKey: 'sk-test', toolBus: bus, registry: createMockRegistry(stepSpy) },
    );

    expect(deleteRes.status).toBe('clarify_required');
    expect(deleteRes.clarificationQuestion?.id).toBe('tier0-clarify-delete:run-t0-del');
    expect(deleteRes.clarificationQuestion?.options.map((o) => o.actionKind)).toEqual([
      'focus-input',
      'send',
      'cancel-local',
    ]);
    expect(stepSpy).not.toHaveBeenCalled();
  });

  it('supersedes awaiting_approval runs on AgentRunInput.supersedePendingApprovals and reclaims cancelled session lock', async () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const pendingRepo = createAgentPendingRunRepository(db);
    pendingRepo.savePendingRun({
      runId: 'old-pending-1',
      sessionId: 'sess-sup',
      assistantMessageId: 'm-old-1',
      stateJson: JSON.stringify({ pendingActions: [] }),
      status: 'awaiting_approval',
      createdAt: '2027-01-01T08:00:00.000Z',
      expiresAt: '2027-01-02T08:00:00.000Z',
    });

    const registry = createMockRegistry(async (req) => {
      const userMsg = req.messages.map((m) => ('content' in m ? String(m.content) : '')).join('\n');
      if (userMsg.includes('挂起模拟')) {
        await new Promise<void>((resolve) => {
          // Intentionally ignore abort signal for a short while to simulate a slow hung cancel unwinding
          setTimeout(resolve, 120);
        });
        return {
          surface: 'chat-completions',
          message: 'hung',
          text: 'late reply',
          toolCalls: [],
        };
      }
      return {
        surface: 'chat-completions',
        message: 'ok',
        text: '新回复完成。',
        toolCalls: [],
      };
    });

    const service = createAIAgentService({
      getSnapshot: () => ({} as DBData),
      getSqliteDatabase: () => db,
      getApiKey: () => 'sk-test',
      registry,
      now: () => '2027-01-01T09:00:00.000Z',
    });

    // 1. Start a slow run, cancel it, and immediately send a follow-up with supersedePendingApprovals=true
    const hungPromise = service.run({
      runId: 'run-hung-1',
      sessionId: 'sess-sup',
      assistantMessageId: 'm-hung-1',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      input: '挂起模拟问题',
    });
    expect(cancelAIRun('run-hung-1')).toBe(true);

    const followUp = await service.run({
      runId: 'run-new-2',
      sessionId: 'sess-sup',
      assistantMessageId: 'm-new-2',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      input: '你好，重新开始吧',
      supersedePendingApprovals: true,
    });

    expect(followUp.ok).toBe(true);
    expect(followUp.status).toBe('completed');
    expect(pendingRepo.getPendingRun('old-pending-1')?.status).toBe('superseded');

    const hungResult = await hungPromise;
    expect(hungResult.status).toBe('cancelled');
    expect(service.hasActiveRun()).toBe(false);

    db.close();
  });
});
