import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelAgentRun,
  consolidateMemoriesViaBridge,
  forgetMemoryItemViaBridge,
  getMemoryCenterSnapshot,
  isAgentRuntimeAvailable,
  isMemoryCenterAvailable,
  listPendingAgentRuns,
  mapAgentRunResultToChatTurn,
  refreshPendingAgentRun,
  rejectAgentRun,
  resolveProfileProposalViaBridge,
  resumeAgentRun,
  resumeAgentRunThroughBridge,
  runAgentTurnThroughBridge,
  setProfileLockViaBridge,
  updateMemoryItemViaBridge,
  upsertProfileFieldViaBridge,
} from './aiAgentBridge';
import type {
  AgentPendingRunSummary,
  AgentRefreshPendingResult,
  AgentRejectResult,
  AgentRunInput,
  AgentRunResult,
} from '../types/aiAgent';
import type { ElectronAPI } from '../types/electronApi';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidationResult,
  MemoryForgetResult,
  MemoryItemMutationResult,
  ProfileFieldMutationResult,
  ProfileProposalResolveResultView,
} from '../types/aiMemory';
import type { AIChatStreamEvent, ElectronAPIWithAIStream } from '../types/aiStream';

const NOW = '2026-12-11T08:00:00.000Z';

const setMockElectronAPI = (
  api: Partial<ElectronAPIWithAIStream & Pick<ElectronAPI, 'aiAgentRefreshPending'>> | undefined,
): void => {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  });
};

const createBaseRunResult = (overrides?: Partial<AgentRunResult>): AgentRunResult => ({
  ok: true,
  status: 'completed',
  runId: 'run-1',
  sessionId: 'session-1',
  assistantMessageId: 'msg-assistant-1',
  route: 'agent_loop',
  emotionLevel: 'neutral',
  circadianWindow: 'morning',
  replyText: '已完成任务查询与整理。',
  toolTrace: [],
  usageSummary: {
    promptTokens: 120,
    completionTokens: 60,
    cachedInputTokens: 40,
    steps: 2,
    durationMs: 320,
  },
  error: null,
  ...overrides,
});

const createBaseRunInput = (overrides?: Partial<AgentRunInput>): AgentRunInput => ({
  sessionId: 'session-1',
  assistantMessageId: 'msg-assistant-1',
  providerPreset: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-5',
  input: '帮我查一下今天待办',
  nowIso: NOW,
  ...overrides,
});

describe('aiAgentBridge', () => {
  const originalElectronAPI = window.electronAPI;

  afterEach(() => {
    setMockElectronAPI(originalElectronAPI as Partial<ElectronAPIWithAIStream> | undefined);
    vi.restoreAllMocks();
  });

  describe('availability guards', () => {
    it('reports false when electronAPI or bridge methods are missing', () => {
      setMockElectronAPI(undefined);
      expect(isAgentRuntimeAvailable()).toBe(false);
      expect(isMemoryCenterAvailable()).toBe(false);

      setMockElectronAPI({});
      expect(isAgentRuntimeAvailable()).toBe(false);
      expect(isMemoryCenterAvailable()).toBe(false);
    });

    it('reports true when bridge methods are exposed', () => {
      setMockElectronAPI({
        aiAgentRun: vi.fn(),
        aiMemoryGetSnapshot: vi.fn(),
      });
      expect(isAgentRuntimeAvailable()).toBe(true);
      expect(isMemoryCenterAvailable()).toBe(true);
    });
  });

  describe('mapAgentRunResultToChatTurn', () => {
    it('maps completed run with reasoning, all toolTrace statuses, and replyText', () => {
      const result = createBaseRunResult({
        reasoning: '  先检查今日任务，再核实公开资料。  ',
        toolTrace: [
          {
            toolCallId: 'tc-1',
            toolName: 'tasks.list',
            step: 1,
            riskTier: 'read',
            status: 'succeeded',
            argumentSummary: '{"date":"2026-12-11"}',
            resultSummary: '共 2 条待办',
            durationMs: 150,
          },
          {
            toolCallId: 'tc-2',
            toolName: 'web.search',
            step: 1,
            riskTier: 'read',
            status: 'failed',
            argumentSummary: '{"query":"番茄钟"}',
            errorMessage: '网络超时',
            durationMs: 500,
          },
          {
            toolCallId: 'tc-3',
            toolName: 'tasks.delete',
            step: 2,
            riskTier: 'tier_c',
            status: 'blocked',
            argumentSummary: '{"id":"t-1"}',
            errorMessage: '高风险操作被策略拦截',
            durationMs: 10,
          },
          {
            toolCallId: 'tc-4',
            toolName: 'tasks.create',
            step: 2,
            riskTier: 'tier_b',
            status: 'awaiting_approval',
            argumentSummary: '{"title":"提交周报"}',
            durationMs: 0,
          },
        ],
      });

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'msg-user-1',
        assistantMessageId: 'msg-assistant-1',
        userText: '帮我看看今天待办',
        createdAt: NOW,
        result,
      });

      expect(mapped.userMessage).toEqual({
        id: 'msg-user-1',
        sessionId: 'session-1',
        role: 'user',
        createdAt: NOW,
        text: '帮我看看今天待办',
        blocks: [{ kind: 'text', text: '帮我看看今天待办' }],
        status: 'complete',
      });

      expect(mapped.assistantMessage.id).toBe('msg-assistant-1');
      expect(mapped.assistantMessage.status).toBe('complete');
      expect(mapped.assistantMessage.text).toBe('已完成任务查询与整理。');
      expect(mapped.assistantMessage.errorMessage).toBeUndefined();
      expect(mapped.pendingRun).toBeUndefined();
      expect(mapped.clarification).toBeUndefined();

      expect(mapped.assistantMessage.blocks[0]).toEqual({
        kind: 'thinking',
        text: '先检查今日任务，再核实公开资料。',
      });

      const toolBlock = mapped.assistantMessage.blocks[1];
      expect(toolBlock.kind).toBe('tool-call');
      if (toolBlock.kind === 'tool-call') {
        expect(toolBlock.toolCalls).toEqual([
          {
            id: 'tc-1',
            toolName: 'tasks.list',
            status: 'succeeded',
            startedAt: NOW,
            step: 1,
            finishedAt: '2026-12-11T08:00:00.150Z',
            argumentSummary: '{"date":"2026-12-11"}',
            resultSummary: '共 2 条待办',
          },
          {
            id: 'tc-2',
            toolName: 'web.search',
            status: 'failed',
            startedAt: NOW,
            step: 1,
            finishedAt: '2026-12-11T08:00:00.500Z',
            argumentSummary: '{"query":"番茄钟"}',
            errorMessage: '网络超时',
            externalDataUsed: true,
          },
          {
            id: 'tc-3',
            toolName: 'tasks.delete',
            status: 'blocked',
            startedAt: NOW,
            step: 2,
            finishedAt: '2026-12-11T08:00:00.010Z',
            argumentSummary: '{"id":"t-1"}',
            errorMessage: '高风险操作被策略拦截',
          },
          {
            id: 'tc-4',
            toolName: 'tasks.create',
            status: 'pending',
            startedAt: NOW,
            step: 2,
            argumentSummary: '{"title":"提交周报"}',
          },
        ]);
      }

      expect(mapped.assistantMessage.blocks[2]).toEqual({
        kind: 'text',
        text: '已完成任务查询与整理。',
      });
    });

    it('interleaves multi-step reasoningSteps and toolTrace chronologically by step index', () => {
      const result = createBaseRunResult({
        reasoning: '第二步思考',
        reasoningSteps: [
          { step: 0, text: '第一步思考：先核对今天日程' },
          { step: 1, text: '第二步思考：根据日程整理最终答复' },
        ],
        toolTrace: [
          {
            toolCallId: 'tc-step-0',
            toolName: 'context.get_daily_snapshot',
            step: 0,
            riskTier: 'read',
            status: 'succeeded',
            argumentSummary: '{}',
            resultSummary: '核对了当天的日程与状态',
            durationMs: 25,
          },
        ],
      });

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'u-interleaved',
        assistantMessageId: 'a-interleaved',
        userText: '看看我今天安排',
        createdAt: NOW,
        result,
      });

      expect(mapped.assistantMessage.blocks.map((b) => b.kind)).toEqual([
        'thinking',
        'tool-call',
        'thinking',
        'text',
      ]);
      expect(mapped.assistantMessage.blocks[0]).toEqual({
        kind: 'thinking',
        text: '第一步思考：先核对今天日程',
        step: 0,
      });
      expect(mapped.assistantMessage.blocks[1]).toMatchObject({
        kind: 'tool-call',
        step: 0,
      });
      expect(mapped.assistantMessage.blocks[2]).toEqual({
        kind: 'thinking',
        text: '第二步思考：根据日程整理最终答复',
        step: 1,
      });
    });

    it('constructs live AgentPendingRunSummary when awaiting_approval has pendingActions', () => {
      const result = createBaseRunResult({
        status: 'awaiting_approval',
        replyText: '',
        pendingActions: [
          {
            toolCallId: 'tc-create-1',
            toolName: 'tasks.create',
            riskTier: 'tier_b',
            label: '创建任务「复习线性代数」',
            summary: '明天上午 09:00',
            args: { title: '复习线性代数', planDate: '2026-12-12' },
            expectedVersions: [],
            idempotencyKey: 'idem-1',
          },
        ],
      });

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'msg-user-2',
        assistantMessageId: 'msg-assistant-2',
        userText: '帮我加个明天复习线性代数的任务',
        createdAt: NOW,
        result: { ...result, assistantMessageId: 'msg-assistant-2' },
      });

      expect(mapped.assistantMessage.status).toBe('complete');
      expect(mapped.pendingRun).toEqual({
        runId: 'run-1',
        sessionId: 'session-1',
        assistantMessageId: 'msg-assistant-2',
        status: 'awaiting_approval',
        pendingActions: result.pendingActions,
        expiresAt: '2026-12-12T08:00:00.000Z',
        createdAt: NOW,
        updatedAt: NOW,
      });
    });

    it('maps clarify_required into clarification block and AIClarificationState', () => {
      const result = createBaseRunResult({
        status: 'clarify_required',
        route: 'clarify_first',
        replyText: '你希望删除哪一条具体记录？',
        clarificationPrompt: {
          question: '你希望删除哪一条具体记录？',
          options: ['告诉我要删除的具体任务名称', '先列出最近记录让我选择'],
        },
      });

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'msg-user-3',
        assistantMessageId: 'msg-assistant-3',
        userText: '删掉那个任务',
        createdAt: NOW,
        result,
      });

      expect(mapped.clarification).toBeDefined();
      expect(mapped.clarification?.status).toBe('pending');
      expect(mapped.clarification?.originTurnText).toBe('删掉那个任务');
      expect(mapped.clarification?.question.question).toBe('你希望删除哪一条具体记录？');
      expect(mapped.clarification?.question.options).toHaveLength(2);
      expect(mapped.clarification?.question.options[0]).toMatchObject({
        label: '告诉我要删除的具体任务名称',
        contextAppend: '告诉我要删除的具体任务名称',
      });

      const clarificationBlock = mapped.assistantMessage.blocks.find(
        (block) => block.kind === 'clarification',
      );
      expect(clarificationBlock).toEqual({
        kind: 'clarification',
        questions: [mapped.clarification!.question],
      });
    });

    it('prefers structured clarificationQuestion with selectionMode, allowFreeform, and options[].actionKind (CLR-01/03)', () => {
      const result = createBaseRunResult({
        status: 'clarify_required',
        route: 'agent_loop',
        replyText: '',
        clarificationPrompt: {
          question: '兜底旧文案',
          options: ['旧选项'],
        },
        clarificationQuestion: {
          id: 'clarify-tool:run-1',
          question: '你喝了多少毫升，以及是否顺便记为下午时段？',
          selectionMode: 'multi',
          allowFreeform: false,
          options: [
            { id: 'opt-250', label: '250 毫升', contextAppend: '喝了 250 毫升', actionKind: 'send' },
            { id: 'opt-type', label: '我直接输入具体数量', actionKind: 'focus-input' },
            { id: 'opt-cancel', label: '暂不记录', actionKind: 'cancel-local' },
          ],
        },
      });

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'msg-user-3b',
        assistantMessageId: 'msg-assistant-3b',
        userText: '帮我记一下喝水',
        createdAt: NOW,
        result,
      });

      expect(mapped.assistantMessage.text).toBe('你喝了多少毫升，以及是否顺便记为下午时段？');
      expect(mapped.clarification).toMatchObject({
        allowFreeform: false,
        question: {
          id: 'clarify-tool:run-1',
          question: '你喝了多少毫升，以及是否顺便记为下午时段？',
          selectionMode: 'multiple',
          options: [
            { id: 'opt-250', label: '250 毫升', contextAppend: '喝了 250 毫升', actionKind: 'send' },
            { id: 'opt-type', label: '我直接输入具体数量', contextAppend: '', actionKind: 'focus-input' },
            { id: 'opt-cancel', label: '暂不记录', contextAppend: '', actionKind: 'cancel-local' },
          ],
        },
      });
    });

    it('maps error and cancelled statuses with failed/complete status, errorMessage, and warning block', () => {
      const errorResult = createBaseRunResult({
        ok: false,
        status: 'error',
        replyText: '',
        error: {
          code: 'upstream_timeout',
          message: '模型响应超时，请稍后重试',
          retryable: true,
        },
      });
      const mappedError = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'u-err',
        assistantMessageId: 'a-err',
        userText: '总结本周',
        createdAt: NOW,
        result: errorResult,
      });
      expect(mappedError.assistantMessage.status).toBe('failed');
      expect(mappedError.assistantMessage.errorMessage).toBe('模型响应超时，请稍后重试');
      expect(mappedError.assistantMessage.blocks.some((block) => block.kind === 'text')).toBe(false);
      expect(mappedError.assistantMessage.blocks).toContainEqual({
        kind: 'warning',
        warnings: ['模型响应超时，请稍后重试'],
      });

      const cancelledResult = createBaseRunResult({
        ok: false,
        status: 'cancelled',
        replyText: '已生成半截内容',
        error: {
          code: 'cancelled',
          message: '已手动停止生成。',
          retryable: false,
        },
      });
      const mappedCancelled = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'u-can',
        assistantMessageId: 'a-can',
        userText: '写一段总结',
        createdAt: NOW,
        result: cancelledResult,
      });
      expect(mappedCancelled.assistantMessage.status).toBe('complete');
      expect(mappedCancelled.assistantMessage.errorMessage).toBe('已手动停止生成。');
      expect(mappedCancelled.assistantMessage.text).toBe('已生成半截内容');
      expect(mappedCancelled.assistantMessage.blocks).toContainEqual({
        kind: 'warning',
        warnings: ['已手动停止生成。'],
      });
    });
  });

  describe('runAgentTurnThroughBridge', () => {
    it('throws when agent runtime bridge is unavailable', async () => {
      setMockElectronAPI(undefined);
      await expect(
        runAgentTurnThroughBridge({
          input: createBaseRunInput(),
          userText: '你好',
        }),
      ).rejects.toThrow('当前环境暂不支持 AI 助手对话功能');
    });

    it('subscribes to stream events, forwards deltas, handles skill/tool/workbench events, and unsubscribes in finally', async () => {
      let listener: ((event: AIChatStreamEvent) => void) | undefined;
      const unsubscribe = vi.fn();
      const aiStreamSubscribe = vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
        expect(runId).toBe('run-stream-1');
        listener = cb;
        return unsubscribe;
      });
      const aiAgentRun = vi.fn(async (input: AgentRunInput) => {
        expect(input.runId).toBe('run-stream-1');
        expect(input.assistantMessageId).toBe('msg-stream-1');
        listener?.({
          runId: 'run-stream-1',
          kind: 'skill-loaded',
          payload: JSON.stringify({ name: 'planning-and-study', category: 'planning' }),
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'tool-call-start',
          payload: JSON.stringify({ toolCallId: 'c1', toolName: 'tasks.list' }),
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'reasoning-delta',
          payload: '思考片段',
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'text-delta',
          payload: '正文片段',
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'status',
          payload: '整理中…',
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'reset',
          payload: '',
          at: NOW,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'replace-final-reply',
          payload: '终态对账后的正文',
          at: NOW,
          stepIndex: 2,
        });
        listener?.({
          runId: 'run-stream-1',
          kind: 'skill-loaded',
          payload: '{broken skill',
          at: NOW,
        });
        return createBaseRunResult({
          runId: input.runId!,
          assistantMessageId: input.assistantMessageId,
        });
      });

      setMockElectronAPI({ aiAgentRun, aiStreamSubscribe });

      const onDelta = vi.fn();
      const onSkillLoaded = vi.fn();

      const output = await runAgentTurnThroughBridge({
        input: createBaseRunInput(),
        userText: '帮我规划线性代数复习',
        userMessageId: 'user-stream-1',
        streamHandle: {
          runId: 'run-stream-1',
          assistantMessageId: 'msg-stream-1',
          isCancelled: () => false,
          onDelta,
        },
        onSkillLoaded,
      });

      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(onSkillLoaded).toHaveBeenCalledTimes(1);
      expect(onSkillLoaded).toHaveBeenCalledWith('planning-and-study');

      const deltaKinds = onDelta.mock.calls.map(([evt]) => (evt as AIChatStreamEvent).kind);
      expect(deltaKinds).toEqual([
        'status',
        'tool-call-start',
        'reasoning-delta',
        'text-delta',
        'status',
        'reset',
        'replace-final-reply',
      ]);
      expect(onDelta.mock.calls[6]?.[0]).toEqual({
        runId: 'run-stream-1',
        kind: 'replace-final-reply',
        payload: '终态对账后的正文',
        at: NOW,
        stepIndex: 2,
      });
      expect(onDelta.mock.calls[0]?.[0]?.payload).toBe('正在准备「排期规划与学业陪跑」…');
      expect(onDelta.mock.calls[0]?.[0]?.payload).not.toContain('planning-and-study');
      expect(output.userMessage.id).toBe('user-stream-1');
      expect(output.assistantMessage.id).toBe('msg-stream-1');
    });

    it('subscribes to stream events during resumeAgentRunThroughBridge and unsubscribes on completion', async () => {
      let listener: ((event: AIChatStreamEvent) => void) | undefined;
      const unsubscribe = vi.fn();
      const aiStreamSubscribe = vi.fn((runId: string, cb: (event: AIChatStreamEvent) => void) => {
        expect(runId).toBe('run-resume-stream-1');
        listener = cb;
        return unsubscribe;
      });
      const aiAgentResume = vi.fn(async () => {
        listener?.({
          runId: 'run-resume-stream-1',
          kind: 'tool-call-start',
          payload: JSON.stringify({ toolCallId: 'tc-1', toolName: 'tasks.create' }),
          at: NOW,
        });
        listener?.({
          runId: 'run-resume-stream-1',
          kind: 'text-delta',
          payload: '审批后流式回复片段',
          at: NOW,
        });
        return createBaseRunResult({
          runId: 'run-resume-stream-1',
          replyText: '审批后流式回复片段',
        });
      });
      const aiCancelRun = vi.fn(async () => true);

      setMockElectronAPI({ aiAgentResume, aiStreamSubscribe, aiCancelRun });

      const onDelta = vi.fn();
      const res = await resumeAgentRunThroughBridge({
        input: {
          runId: 'run-resume-stream-1',
          providerPreset: 'openai',
          approvedToolCallIds: ['tc-1'],
        },
        streamHandle: {
          isCancelled: () => false,
          onDelta,
        },
      });

      expect(res.ok).toBe(true);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(onDelta).toHaveBeenCalledTimes(2);
      expect(onDelta.mock.calls[0]?.[0]?.kind).toBe('tool-call-start');
      expect(onDelta.mock.calls[1]?.[0]).toMatchObject({
        kind: 'text-delta',
        payload: '审批后流式回复片段',
      });

      const cancelled = await cancelAgentRun('run-resume-stream-1');
      expect(cancelled).toBe(true);
      expect(aiCancelRun).toHaveBeenCalledWith('run-resume-stream-1');
    });

    it('still unsubscribes on error and ignores events after cancellation', async () => {
      let listener: ((event: AIChatStreamEvent) => void) | undefined;
      const unsubscribe = vi.fn();
      let cancelled = false;
      const onDelta = vi.fn();

      setMockElectronAPI({
        aiStreamSubscribe: vi.fn((_runId, cb) => {
          listener = cb;
          return unsubscribe;
        }),
        aiAgentRun: vi.fn(async () => {
          cancelled = true;
          listener?.({
            runId: 'run-err',
            kind: 'text-delta',
            payload: 'cancelled delta',
            at: NOW,
          });
          throw new Error('IPC channel broken');
        }),
      });

      await expect(
        runAgentTurnThroughBridge({
          input: createBaseRunInput({ runId: 'run-err' }),
          userText: '测试中断',
          streamHandle: {
            runId: 'run-err',
            assistantMessageId: 'msg-err',
            isCancelled: () => cancelled,
            onDelta,
          },
        }),
      ).rejects.toThrow('IPC channel broken');

      expect(onDelta).not.toHaveBeenCalled();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('IPC wrappers with guards', () => {
    it('returns safe fallback values when electronAPI bridge methods are absent', async () => {
      setMockElectronAPI(undefined);

      const resumed = await resumeAgentRun({
        runId: 'run-1',
        providerPreset: 'openai',
      });
      expect(resumed.ok).toBe(false);
      expect(resumed.status).toBe('error');

      const rejected = await rejectAgentRun({ runId: 'run-1' });
      expect(rejected.ok).toBe(false);
      expect(rejected.runId).toBe('run-1');

      const refreshed = await refreshPendingAgentRun({ runId: 'run-1' });
      expect(refreshed).toEqual({
        ok: false,
        runId: 'run-1',
        status: 'not_found',
        message: '当前环境暂不支持刷新待确认操作',
      });

      expect(await listPendingAgentRuns('session-1')).toEqual([]);
      expect(await getMemoryCenterSnapshot()).toBeNull();
      expect(await consolidateMemoriesViaBridge()).toBeNull();

      expect(
        await upsertProfileFieldViaBridge({
          fieldKey: 'sleep_target',
          category: 'wellness',
          label: '作息目标',
          valueText: '23:00',
        }),
      ).toMatchObject({ ok: false });

      expect(
        await setProfileLockViaBridge({ fieldKey: 'sleep_target', locked: true }),
      ).toMatchObject({ ok: false });

      expect(
        await resolveProfileProposalViaBridge({ proposalId: 'p1', decision: 'accepted' }),
      ).toEqual({
        ok: false,
        reason: 'unavailable',
        error: '个人画像与记忆功能尚未准备好，请稍后再试。',
        proposal: null,
        field: null,
      });

      expect(
        await updateMemoryItemViaBridge({ id: 'm1', pinned: true }),
      ).toMatchObject({ ok: false });

      expect(
        await forgetMemoryItemViaBridge({ id: 'm1', reason: '不再需要' }),
      ).toMatchObject({ ok: false, forgotten: false });
    });

    it('forwards all agent and memory wrapper calls cleanly when bridge methods exist', async () => {
      const resumeResult = createBaseRunResult({ status: 'completed' });
      const rejectResult: AgentRejectResult = {
        ok: true,
        runId: 'run-1',
        status: 'rejected',
        message: '已取消',
      };
      const refreshResult: AgentRefreshPendingResult = {
        ok: true,
        runId: 'run-1',
        status: 'refreshed',
        message: '已刷新最新版本',
        pendingRun: {
          runId: 'run-1',
          sessionId: 'session-1',
          assistantMessageId: 'msg-1',
          status: 'awaiting_approval',
          pendingActions: [],
          expiresAt: '2026-12-12T08:00:00.000Z',
          createdAt: NOW,
          updatedAt: NOW,
        },
      };
      const pendingList: AgentPendingRunSummary[] = [
        {
          runId: 'run-1',
          sessionId: 'session-1',
          assistantMessageId: 'msg-1',
          status: 'awaiting_approval',
          pendingActions: [],
          expiresAt: '2026-12-12T08:00:00.000Z',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ];
      const snapshot: AgentMemoryCenterSnapshot = {
        generatedAt: NOW,
        profileFields: [],
        pendingProposals: [],
        memories: [],
        softCommitments: [],
      };
      const profileRes: ProfileFieldMutationResult = { ok: true, field: null };
      const proposalRes: ProfileProposalResolveResultView = {
        ok: true,
        proposal: null,
        field: null,
      };
      const memUpdateRes: MemoryItemMutationResult = { ok: true, memory: null };
      const memForgetRes: MemoryForgetResult = { ok: true, forgotten: true };
      const consolidateRes: MemoryConsolidationResult = {
        scannedJournals: 3,
        scannedReviews: 1,
        extractedFacts: 2,
        promotedSemantic: 1,
        proposedProfileUpdates: 1,
        archivedByDecay: 0,
        skippedExcluded: 0,
        ranAt: NOW,
      };

      const mocks = {
        aiAgentResume: vi.fn().mockResolvedValue(resumeResult),
        aiAgentReject: vi.fn().mockResolvedValue(rejectResult),
        aiAgentRefreshPending: vi.fn().mockResolvedValue(refreshResult),
        aiAgentListPending: vi.fn().mockResolvedValue(pendingList),
        aiMemoryGetSnapshot: vi.fn().mockResolvedValue(snapshot),
        aiProfileUpsert: vi.fn().mockResolvedValue(profileRes),
        aiProfileSetLock: vi.fn().mockResolvedValue(profileRes),
        aiProfileResolveProposal: vi.fn().mockResolvedValue(proposalRes),
        aiMemoryUpdate: vi.fn().mockResolvedValue(memUpdateRes),
        aiMemoryForget: vi.fn().mockResolvedValue(memForgetRes),
        aiMemoryConsolidate: vi.fn().mockResolvedValue(consolidateRes),
      };
      setMockElectronAPI(mocks);

      expect(await resumeAgentRun({ runId: 'run-1', providerPreset: 'openai' })).toBe(resumeResult);
      expect(await rejectAgentRun({ runId: 'run-1', reason: '取消' })).toBe(rejectResult);
      expect(await refreshPendingAgentRun({ runId: 'run-1' })).toBe(refreshResult);
      expect(await listPendingAgentRuns('session-1')).toBe(pendingList);
      expect(await getMemoryCenterSnapshot({ limit: 20 })).toBe(snapshot);
      expect(
        await upsertProfileFieldViaBridge({
          fieldKey: 'sleep',
          category: 'wellness',
          label: '睡眠',
          valueText: '7.5h',
        }),
      ).toBe(profileRes);
      expect(await setProfileLockViaBridge({ fieldKey: 'sleep', locked: true })).toBe(profileRes);
      expect(
        await resolveProfileProposalViaBridge({ proposalId: 'p1', decision: 'accepted' }),
      ).toBe(proposalRes);
      expect(await updateMemoryItemViaBridge({ id: 'm1', pinned: true })).toBe(memUpdateRes);
      expect(await forgetMemoryItemViaBridge({ id: 'm1', reason: '过时' })).toBe(memForgetRes);
      expect(await consolidateMemoriesViaBridge({ lookbackDays: 7 })).toBe(consolidateRes);

      expect(mocks.aiAgentRefreshPending).toHaveBeenCalledWith({ runId: 'run-1' });
      expect(mocks.aiAgentListPending).toHaveBeenCalledWith('session-1');
      expect(mocks.aiMemoryGetSnapshot).toHaveBeenCalledWith({ limit: 20 });
      expect(mocks.aiMemoryConsolidate).toHaveBeenCalledWith({ lookbackDays: 7 });
    });

    it('redacts sensitive secrets/paths, forwards incognito option, prefers backend timestamps/expiresAt, and converts IPC rejections (AI-037/AI-116/AI-146/AI-173)', async () => {
      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'param-session',
        userMessageId: 'u-sec',
        assistantMessageId: 'param-assistant',
        userText: '读取日记',
        createdAt: NOW,
        result: createBaseRunResult({
          sessionId: 'server-session',
          assistantMessageId: 'server-assistant',
          status: 'awaiting_approval',
          pendingExpiresAt: '2026-12-15T00:00:00.000Z',
          pendingActions: [
            {
              toolCallId: 'tc-p',
              toolName: 'notes.update_note',
              riskTier: 'tier_b',
              label: '更新笔记',
              summary: '更新内容',
              args: {},
              expectedVersions: [],
              idempotencyKey: 'idem-p',
            },
          ],
          toolTrace: [
            {
              toolCallId: 'tc-sec',
              toolName: 'notes.read',
              step: 0,
              riskTier: 'read',
              status: 'succeeded',
              argumentSummary: 'path=C:\\Users\\alice\\notes\\secret.md',
              resultSummary: 'Bearer sk-proj-1234567890abcdef',
              startedAt: '2026-12-11T07:59:50.000Z',
              finishedAt: '2026-12-11T07:59:52.000Z',
              durationMs: 2000,
            },
          ],
        }),
      });

      expect(mapped.pendingRun?.sessionId).toBe('param-session');
      expect(mapped.pendingRun?.assistantMessageId).toBe('param-assistant');
      expect(mapped.pendingRun?.expiresAt).toBe('2026-12-15T00:00:00.000Z');
      const toolBlock = mapped.assistantMessage.blocks.find((block) => block.kind === 'tool-call');
      expect(toolBlock?.kind).toBe('tool-call');
      if (toolBlock?.kind === 'tool-call') {
        expect(toolBlock.toolCalls[0]?.startedAt).toBe('2026-12-11T07:59:50.000Z');
        expect(toolBlock.toolCalls[0]?.finishedAt).toBe('2026-12-11T07:59:52.000Z');
        expect(toolBlock.toolCalls[0]?.argumentSummary).not.toContain('C:\\Users\\alice');
        expect(toolBlock.toolCalls[0]?.resultSummary).not.toContain('sk-proj-1234567890abcdef');
      }

      const aiAgentListPending = vi.fn().mockResolvedValue([]);
      const aiAgentReject = vi.fn().mockRejectedValue(new Error('Error invoking remote method: EXTERNAL_WRITE_LEASE_ACTIVE'));
      setMockElectronAPI({ aiAgentListPending, aiAgentReject });

      await listPendingAgentRuns('incognito:1', { incognito: true });
      expect(aiAgentListPending).toHaveBeenCalledWith('incognito:1', { incognito: true });

      const rejected = await rejectAgentRun({ runId: 'run-lease' });
      expect(rejected.ok).toBe(false);
      expect(rejected.message).not.toContain('Error invoking remote method');
    });

    it('A-FE-13: sanitizes cancelled error messages and deduplicates matching text/warning blocks', () => {
      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'u-can-sec',
        assistantMessageId: 'a-can-sec',
        userText: '测试取消脱敏',
        createdAt: NOW,
        result: createBaseRunResult({
          ok: false,
          status: 'cancelled',
          replyText: '',
          error: {
            code: 'cancelled',
            message: "Error invoking remote method 'ai:agent-run': SQLITE_BUSY",
            retryable: false,
          },
        }),
      });
      expect(mapped.assistantMessage.text).toBe('本地数据正在保存中，请稍后再试。');
      expect(mapped.assistantMessage.errorMessage).toBe('本地数据正在保存中，请稍后再试。');
      expect(mapped.assistantMessage.blocks.filter((b) => b.kind === 'text')).toHaveLength(0);
      expect(mapped.assistantMessage.blocks).toContainEqual({
        kind: 'warning',
        warnings: ['本地数据正在保存中，请稍后再试。'],
      });
    });

    it('guards non-finite toolTrace durationMs in computeOffsetIso and trims runId when subscribing in resumeAgentRunThroughBridge', async () => {
      const mapped = mapAgentRunResultToChatTurn({
        sessionId: 'session-1',
        userMessageId: 'u-nan-dur',
        assistantMessageId: 'a-nan-dur',
        userText: '测试 NaN 时长',
        createdAt: NOW,
        result: createBaseRunResult({
          toolTrace: [
            {
              toolCallId: 'tc-nan',
              toolName: 'tasks.list',
              step: 0,
              riskTier: 'read',
              status: 'succeeded',
              argumentSummary: '',
              startedAt: NOW,
              durationMs: Number.NaN,
            },
          ],
        }),
      });
      const toolBlock = mapped.assistantMessage.blocks.find((b) => b.kind === 'tool-call');
      expect(toolBlock?.kind).toBe('tool-call');
      if (toolBlock?.kind === 'tool-call') {
        expect(toolBlock.toolCalls[0]?.finishedAt).toBe(NOW);
      }

      const subscribedRunIds: string[] = [];
      const aiStreamSubscribe = vi.fn((runId: string) => {
        subscribedRunIds.push(runId);
        return () => {};
      });
      const aiAgentResume = vi.fn().mockResolvedValue(createBaseRunResult({ runId: 'run-trimmed' }));
      setMockElectronAPI({ aiStreamSubscribe, aiAgentResume });

      await resumeAgentRunThroughBridge({
        input: { runId: '  run-trimmed  ', providerPreset: 'openai' },
        streamHandle: { isCancelled: () => false, onDelta: vi.fn() },
      });
      expect(subscribedRunIds).toEqual(['run-trimmed']);
    });
  });
});
