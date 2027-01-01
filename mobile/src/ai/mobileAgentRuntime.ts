import type {
  MobileAgentResumeInput,
  MobileAgentTurnInput,
  MobileCorrelationReport,
  MobileEnergyBudget,
  MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import type {
  AgentExpectedVersion,
  AgentMemoryCenterSnapshot,
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRunResult,
  AgentToolTraceItem,
  AIChatStreamEvent,
  AppSettings,
  MemoryStatus,
  ProfileFieldUpsertRequest,
  UserProfileFieldView,
} from '@/shared/desktopCore';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';
import {
  applyGuardedProfileMutation,
  buildMemoryCenterSnapshot,
  buildMemoryTailContext,
} from './memoryEngine';
import {
  applyModifiedArgs,
  captureExpectedVersions,
  classifyWriteRisk,
  computeIdempotencyKey,
  isNotesWriteTool,
  isWellnessWriteTool,
  verifyExpectedVersions,
} from './riskPolicyAndOcc';
import {
  computeEnergyBudgetForDate,
  computeMobileCorrelationReport,
} from './signatureTools';
import {
  callOpenAiCompatibleStep,
  stripInternalToolMarkup,
  THINKING_AGENT_STEP_MAX_TOKENS,
  type AgentChatMessage,
} from './sseClient';
import {
  analyzeTier0Perception,
  CRISIS_HARD_STOP_REPLY,
} from './tier0Perception';
import { createMobileToolRegistry } from './toolRegistry';
import type {
  MobileChatHistoryRecord,
  MobileLiveFocusSnapshot,
  MobileToolExecutionContext,
} from './toolTypes';
import { createUndoEngine } from './undoEngine';

const MAX_AGENT_STEPS = 6;
const PENDING_RUN_TTL_MS = 24 * 60 * 60 * 1000;

const SYSTEM_PROMPT = [
  '你是青竹（Qingzhu）移动端生活与成长助手，使用自然、诚实、克制的简体中文回复。',
  '1. 低风险查询与安全记录可直接执行并说明结果与可撤销方式；涉及删除、覆盖、批量改期、笔记修改或高影响任务改动时必须等待用户审批确认。',
  '2. 绝对禁止硬删除、清空全库或接触任何 API 密钥与私密凭证。',
  '3. 分析跨维度规律时必须遵守 5 天同日有效样本门槛，样本不足时坦诚说明暂不能下结论。',
  '4. 绝不输出任何内部工具调用标签（如 <tool_call>、<think>、DSML 等）。',
].join('\n');

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const addMsToIso = (baseIso: string, deltaMs: number): string => {
  const parsed = Date.parse(baseIso);
  if (!Number.isFinite(parsed)) {
    return baseIso;
  }
  return new Date(parsed + deltaMs).toISOString();
};

const summarizeArgs = (args: Record<string, unknown>): string => {
  try {
    const raw = JSON.stringify(args);
    return raw.length > 140 ? `${raw.slice(0, 140)}…` : raw;
  } catch {
    return '{}';
  }
};

const buildExpectedVersionRefsForTool = (
  toolName: string,
  args: Record<string, unknown>,
  logicalToday: string,
): Array<{ collection: string; entityId: string; date?: string; notePath?: string }> => {
  if (typeof args.taskId === 'string' && args.taskId.trim()) {
    return [{ collection: 'tasks', entityId: args.taskId.trim() }];
  }
  if (Array.isArray(args.taskIds)) {
    return args.taskIds
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .map((id) => ({ collection: 'tasks', entityId: id.trim() }));
  }
  if (toolName.startsWith('journal.')) {
    const date = typeof args.date === 'string' ? args.date : logicalToday;
    return [{ collection: 'journals', entityId: date, date }];
  }
  if (toolName.startsWith('notes.') && typeof args.relativePath === 'string') {
    return [{ collection: 'notes', entityId: args.relativePath, notePath: args.relativePath }];
  }
  if (typeof args.recordId === 'string' && args.recordId.trim()) {
    if (toolName.startsWith('diet.')) return [{ collection: 'dietRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('sleep.')) return [{ collection: 'sleepRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('habitRecord.')) return [{ collection: 'habitRecords', entityId: args.recordId.trim() }];
    if (toolName.startsWith('taskProgress.')) return [{ collection: 'progressRecords', entityId: args.recordId.trim() }];
  }
  if (toolName === 'memory.forget' && typeof args.memoryId === 'string') {
    return [{ collection: 'memoryItems', entityId: args.memoryId.trim() }];
  }
  if (toolName === 'settings.update_public') {
    return [{ collection: 'settings', entityId: 'settings' }];
  }
  if (toolName.startsWith('weeklyReview.') && typeof args.startDate === 'string') {
    return [{ collection: 'weeklyReviews', entityId: args.startDate, date: args.startDate }];
  }
  return [];
};

const parsePendingActionsFromStateJson = (stateJson: string): AgentPendingActionDraft[] => {
  try {
    const parsed: unknown = JSON.parse(stateJson);
    if (!isPlainRecord(parsed) || !Array.isArray(parsed.pendingActions)) {
      return [];
    }
    return parsed.pendingActions as AgentPendingActionDraft[];
  } catch {
    return [];
  }
};

const buildToolLabel = (toolName: string): string => {
  const labels: Record<string, string> = {
    'task.create': '创建任务（可微调字段）',
    'task.updateFields': '修改任务字段',
    'task.softDelete': '移入任务回收站',
    'tasks.batch_reschedule': '批量改期任务',
    'tasks.batch_update': '批量修改任务',
    'journal.replaceDay': '替换当日日记',
    'notes.create_note': '新建笔记',
    'notes.append_to_note': '追加笔记内容',
    'notes.update_note': '更新笔记内容',
    'course.setException': '登记调停课异常',
    'memory.forget': '遗忘长期记忆',
    'weeklyReview.replace': '替换周复盘',
    'weeklyReview.softDelete': '删除周复盘',
    'settings.update_public': '调整高敏偏好开关',
  };
  return labels[toolName] ?? `确认执行 ${toolName}`;
};

const buildPendingSummary = (toolName: string, args: Record<string, unknown>): string => {
  if (typeof args.title === 'string' && args.title.trim()) {
    return `${buildToolLabel(toolName)}：「${args.title.trim()}」`;
  }
  if (typeof args.relativePath === 'string' && args.relativePath.trim()) {
    return `${buildToolLabel(toolName)}：「${args.relativePath.trim()}」`;
  }
  if (typeof args.date === 'string' && args.date.trim()) {
    return `${buildToolLabel(toolName)}（${args.date.trim()}）`;
  }
  return buildToolLabel(toolName);
};

export interface CreateMobileAgentRuntimeDeps {
  internals: SqlitePlatformAdapterInternals;
  anchorDate?: string;
  fetchImpl?: typeof fetch;
}

export type MobileAgentRuntime = MobilePlatformAdapter['ai'] & {
  getToolCatalogSummary: () => { coreCount: number; extraCount: number; totalCount: number };
};

/**
 * 创建移动端完整 AI 智能体运行时（支持真流式 SSE + 多步工具循环 + Tier 0/A/B/C 分级 + OCC/幂等 + 撤销引擎 + 免密钥演示沙盒）。
 */
export function createMobileAgentRuntime(
  deps: CreateMobileAgentRuntimeDeps,
): MobileAgentRuntime {
  const { internals } = deps;
  const anchorDate = deps.anchorDate ?? internals.anchorDate;
  const registry = createMobileToolRegistry();
  const undoEngine = createUndoEngine(internals);
  const notesTrash = new Map<string, { path: string; content: string; deletedAt: string }>();
  const chatHistory: MobileChatHistoryRecord[] = [];
  const liveFocus: MobileLiveFocusSnapshot = {
    status: 'idle',
    mode: 'pomodoro',
    taskId: null,
    label: '专注计时',
    durationMinutes: 25,
    elapsedSeconds: 0,
    idlePreviewMinutes: 25,
    floatingVisible: false,
    startedAt: null,
    updatedAt: `${anchorDate}T09:00:00.000+08:00`,
  };
  let runSeq = 0;

  const makeNowIso = (): string => `${anchorDate}T12:00:00.000+08:00`;

  const emitEvent = (
    onStream: ((event: AIChatStreamEvent) => void) | undefined,
    runId: string,
    kind: AIChatStreamEvent['kind'],
    payload: string,
    stepIndex?: number,
  ): void => {
    onStream?.({
      runId,
      kind,
      payload,
      at: makeNowIso(),
      ...(stepIndex !== undefined ? { stepIndex } : {}),
    });
  };

  const captureVersionsWithNotesAndMemory = async (
    refs: readonly { collection: string; entityId: string; date?: string; notePath?: string }[],
  ): Promise<AgentExpectedVersion[]> => {
    const snap = await internals.collections.getSnapshot();
    const versions = captureExpectedVersions(snap, refs);
    const enriched: AgentExpectedVersion[] = [];
    for (const v of versions) {
      if (v.collection === 'notes' || v.notePath) {
        const doc = await internals.notesFs.readNote(v.notePath ?? v.entityId);
        enriched.push({
          ...v,
          expectedContentHash: doc?.sha256 ?? null,
        });
      } else if (v.collection === 'memoryItems') {
        const mem = await internals.aiMemory.getMemoryItem(v.entityId, { includeDeleted: true });
        enriched.push({
          ...v,
          expectedUpdatedAt: mem?.lastConfirmedAt ?? null,
          expectedContentHash: mem ? `${mem.title}::${mem.content}` : null,
        });
      } else {
        enriched.push(v);
      }
    }
    return enriched;
  };

  const createToolContext = async (
    sessionId: string,
    runId: string,
    toolCallId: string,
    logicalToday: string,
    loadedExtraDomains: Set<string>,
    settings: AppSettings,
  ): Promise<MobileToolExecutionContext> => ({
    internals,
    undoEngine,
    liveFocus,
    notesTrash,
    chatHistory,
    nowIso: makeNowIso(),
    logicalToday,
    sessionId,
    runId,
    toolCallId,
    settings,
    loadedExtraDomains,
    fetchImpl: deps.fetchImpl,
    webSearchKey: await internals.secretStore.getWebSearchKey(),
  });

  const isLocalRecordsReadBlocked = (toolName: string, settings: AppSettings): boolean => {
    if (settings.ai?.allowLocalRecordsRead !== false) return false;
    const tool = registry.getTool(toolName);
    return Boolean(tool?.readOnly && toolName !== 'settings.get_public' && toolName !== 'tools.load_extra' && toolName !== 'web.search');
  };

  const runDemoSandboxTurn = async (
    input: MobileAgentTurnInput,
    runId: string,
    assistantMessageId: string,
    perception: ReturnType<typeof analyzeTier0Perception>,
    settings: AppSettings,
    onStream?: (event: AIChatStreamEvent) => void,
  ): Promise<AgentRunResult> => {
    const nowIso = makeNowIso();
    const loadedExtraDomains = new Set<string>();
    const toolTrace: AgentToolTraceItem[] = [];
    const normalized = input.input.trim();
    const activeDate = input.activeDate ?? perception.logicalToday;

    emitEvent(onStream, runId, 'status', '免密钥演示沙盒已启动，正在读取本地状态…', 0);
    emitEvent(
      onStream,
      runId,
      'reasoning-delta',
      '已进入免密钥演示沙盒：先读取本地真实快照，再根据意图演示只读洞察、可撤销低风险写入或待审批确认卡。',
      0,
    );

    const ctx = await createToolContext(
      input.sessionId,
      runId,
      'tc-demo-read-1',
      activeDate,
      loadedExtraDomains,
      settings,
    );

    // 1. 精力预算请求
    if (/精力|预算|负荷|课表|排期/.test(normalized)) {
      emitEvent(onStream, runId, 'tool-call-start', 'planning.get_energy_budget', 0);
      const budgetTool = registry.getTool('planning.get_energy_budget')!;
      const outcome = await budgetTool.execute({ startDate: activeDate, endDate: activeDate }, ctx);
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-energy-1',
        toolName: 'planning.get_energy_budget',
        step: 0,
        riskTier: 'read',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ startDate: activeDate, endDate: activeDate }),
        resultSummary: summary,
        durationMs: 4,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary} 你也可以点击下方按钮查看完整精力预算与深度专注建议。`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
      chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行精力预算测算。',
        reasoningSteps: [{ step: 0, text: '调用 planning.get_energy_budget 汇总睡眠、课表与历史峰值时段。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 6 },
      };
    }

    // 2. 关联洞察请求（强制 5 天样本门槛）
    if (/关联|规律|相关性|趋势|睡眠.*专注/.test(normalized)) {
      emitEvent(onStream, runId, 'tool-call-start', 'patterns.correlate', 0);
      const corrTool = registry.getTool('patterns.correlate')!;
      const outcome = await corrTool.execute(
        { dimensions: ['sleep', 'focus', 'mood'], endDate: activeDate },
        ctx,
      );
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-corr-1',
        toolName: 'patterns.correlate',
        step: 0,
        riskTier: 'read',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ dimensions: ['sleep', 'focus', 'mood'], endDate: activeDate }),
        resultSummary: summary,
        durationMs: 5,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary}`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
      chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行多维关联分析（遵守 5 天同日样本门槛）。',
        reasoningSteps: [{ step: 0, text: '调用 patterns.correlate 检查有效同日交叉样本天数。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 7 },
      };
    }

    // 3. 明确饮水/专注低风险自动记录（演示真实 Tier A + 一键撤销）
    if (/喝水|饮水|\d+\s*ml/i.test(normalized)) {
      const mlMatch = normalized.match(/(\d{2,4})\s*ml/i);
      const amount = mlMatch ? Number(mlMatch[1]) : 300;
      const waterTool = registry.getTool('water.setAmount')!;
      emitEvent(onStream, runId, 'tool-call-start', 'water.setAmount', 0);
      const outcome = await waterTool.execute({ date: activeDate, amount, mode: 'add' }, ctx);
      const summary = outcome.kind === 'ok' ? outcome.summary : outcome.message;
      toolTrace.push({
        toolCallId: 'tc-demo-water-1',
        toolName: 'water.setAmount',
        step: 0,
        riskTier: 'tier_a',
        status: outcome.kind === 'ok' ? 'succeeded' : 'blocked',
        argumentSummary: summarizeArgs({ date: activeDate, amount, mode: 'add' }),
        resultSummary: summary,
        undoToken: outcome.kind === 'ok' ? outcome.undoToken : undefined,
        durationMs: 6,
      });
      emitEvent(onStream, runId, 'tool-call-result', summary, 0);
      const replyText = `【免密钥演示沙盒】${summary} 这属于低风险自动记录，你可以随时点击卡片上的「撤销」一键恢复。`;
      emitEvent(onStream, runId, 'text-delta', replyText, 0);
      emitEvent(onStream, runId, 'done', '', 0);
      chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
      chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText,
        reasoning: '演示沙盒执行低风险饮水追加并生成真实撤销凭证。',
        reasoningSteps: [{ step: 0, text: '识别饮水记录意图，直接调用 water.setAmount 并登记逆操作日志。' }],
        toolTrace,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 8 },
      };
    }

    // 4. 默认演示轮次：真实读取快照 + 真实 Tier A 饮水小记（可撤销）或持久化真实 Tier B 审批卡
    const snapTool = registry.getTool('context.get_daily_snapshot')!;
    emitEvent(onStream, runId, 'tool-call-start', 'context.get_daily_snapshot', 0);
    const snapOutcome = await snapTool.execute({ date: activeDate }, ctx);
    const snapSummary = snapOutcome.kind === 'ok' ? snapOutcome.summary : snapOutcome.message;
    toolTrace.push({
      toolCallId: 'tc-demo-snap-1',
      toolName: 'context.get_daily_snapshot',
      step: 0,
      riskTier: 'read',
      status: snapOutcome.kind === 'ok' ? 'succeeded' : 'blocked',
      argumentSummary: summarizeArgs({ date: activeDate }),
      resultSummary: snapSummary,
      durationMs: 4,
    });
    emitEvent(onStream, runId, 'tool-call-result', snapSummary, 0);

    const draftArgs: Record<string, unknown> = {
      title: normalized && normalized.length <= 28 && !/你好|演示|体验/.test(normalized)
        ? normalized
        : '完成分布式系统真题复盘',
      planDate: activeDate,
      startTime: '19:30',
      endTime: '20:30',
      estimatedTime: 60,
      description: '由免密钥演示沙盒生成的待审批任务草稿，支持在确认前直接微调任意字段。',
      scene: 'study',
      quadrant: 'q1',
      isDailyPlan: true,
    };
    const toolCallId = `tc-${runId}-approve-1`;
    const idempotencyKey = computeIdempotencyKey(runId, toolCallId, 'task.create', draftArgs);
    const expectedVersions = await captureVersionsWithNotesAndMemory([]);
    const pendingAction: AgentPendingActionDraft = {
      toolCallId,
      toolName: 'task.create',
      riskTier: 'tier_b',
      label: '创建任务（可微调字段）',
      summary: `新建任务「${String(draftArgs.title)}」并加入 ${activeDate} 计划`,
      args: draftArgs,
      expectedVersions,
      idempotencyKey,
    };
    const expiresAt = addMsToIso(nowIso, PENDING_RUN_TTL_MS);

    await internals.aiMemory.savePendingRun({
      runId,
      sessionId: input.sessionId,
      assistantMessageId,
      stateJson: { pendingActions: [pendingAction] },
      expectedVersions,
      idempotencyKey,
      status: 'awaiting_approval',
      expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    internals.emitChange('memory', runId);

    toolTrace.push({
      toolCallId,
      toolName: 'task.create',
      step: 0,
      riskTier: 'tier_b',
      status: 'awaiting_approval',
      argumentSummary: summarizeArgs(draftArgs),
      resultSummary: '已生成待确认审批卡并持久化至本地数据库',
      durationMs: 3,
    });

    emitEvent(onStream, runId, 'proposal-created', JSON.stringify(pendingAction), 0);

    const replyText = [
      `【免密钥演示沙盒】${snapSummary}`,
      `已为你准备好一条待确认的任务草稿「${String(draftArgs.title)}」（${activeDate} 19:30–20:30，预计 60 分钟）。`,
      '请先在下方确认卡里勾选或微调任意字段，再点击「确认写入」或「暂不执行」。',
    ].join('\n\n');
    emitEvent(onStream, runId, 'text-delta', replyText, 0);
    emitEvent(onStream, runId, 'done', '', 0);

    chatHistory.push({ sessionId: input.sessionId, role: 'user', content: normalized, createdAt: nowIso });
    chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: replyText, createdAt: nowIso });

    return {
      ok: true,
      status: 'awaiting_approval',
      runId,
      sessionId: input.sessionId,
      assistantMessageId,
      route: perception.route,
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      replyText,
      reasoning: '免密钥演示沙盒读取真实本地记录并持久化待审批任务草稿。',
      reasoningSteps: [{ step: 0, text: '先调用 context.get_daily_snapshot 读取当天状态，再创建 Tier B 审批卡写入 agent_pending_runs。' }],
      toolTrace,
      pendingActions: [pendingAction],
      pendingExpiresAt: expiresAt,
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 10 },
    };
  };

  return {
    getToolCatalogSummary: () => registry.getCatalogSummary(),

    async runTurn(input, onStream) {
      runSeq += 1;
      const runId = `run-${anchorDate.replace(/-/g, '')}-${runSeq}`;
      const assistantMessageId = `msg-${runId}`;
      const nowIso = makeNowIso();
      const settings = await internals.collections.getSettings();
      const dayStartHour = settings.schedule?.dayStartHour ?? 0;
      const startOfWeek: 0 | 1 = settings.schedule?.startOfWeek === 0 ? 0 : 1;
      const perception = analyzeTier0Perception(input.input, {
        nowIso,
        dayStartHour,
        startOfWeek,
        replyLength: input.replyLength ?? settings.ai?.replyLength,
        hasHistory: chatHistory.some((m) => m.sessionId === input.sessionId),
      });

      // Tier 0 危机硬拦截：无条件优先于演示模式与外部大模型，严禁触发任何工具。
      if (perception.crisisHardStop) {
        emitEvent(onStream, runId, 'status', '检测到高风险痛苦情绪，已启用安全陪伴通道', 0);
        emitEvent(onStream, runId, 'text-delta', CRISIS_HARD_STOP_REPLY, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: input.input, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: CRISIS_HARD_STOP_REPLY, createdAt: nowIso });
        return {
          ok: true,
          status: 'completed',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: 'fast_path',
          emotionLevel: 'crisis',
          circadianWindow: perception.circadianWindow,
          replyText: CRISIS_HARD_STOP_REPLY,
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
        };
      }

      // 歧义无目标修改/删除拦截
      if (perception.route === 'clarify_first' && perception.clarificationPrompt) {
        const replyText = `${perception.clarificationPrompt.question}\n- ${perception.clarificationPrompt.options.join('\n- ')}`;
        emitEvent(onStream, runId, 'text-delta', replyText, 0);
        emitEvent(onStream, runId, 'done', '', 0);
        return {
          ok: true,
          status: 'clarify_required',
          runId,
          sessionId: input.sessionId,
          assistantMessageId,
          route: 'clarify_first',
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          replyText,
          clarificationPrompt: perception.clarificationPrompt,
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 1 },
        };
      }

      const apiKey = await internals.secretStore.getRawApiKey();
      const useDemoSandbox = input.demoMode === true || !apiKey || !apiKey.trim();
      if (useDemoSandbox) {
        return runDemoSandboxTurn(input, runId, assistantMessageId, perception, settings, onStream);
      }

      const providerPreset = input.providerPreset ?? settings.ai?.providerPreset ?? 'deepseek';
      const baseUrl = input.baseUrl ?? settings.ai?.baseUrl;
      const model = input.model ?? settings.ai?.model ?? 'deepseek-chat';
      const loadedExtraDomains = new Set<string>();
      const memoryTail = await buildMemoryTailContext(internals.aiMemory, input.input, perception.logicalToday);
      const userTail = [input.input.trim(), '', perception.dynamicTailContext, memoryTail]
        .filter((s) => s.trim().length > 0)
        .join('\n\n');

      const messages: AgentChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...chatHistory
          .filter((m) => m.sessionId === input.sessionId)
          .slice(-8)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: userTail },
      ];

      const toolTrace: AgentToolTraceItem[] = [];
      const pendingActions: AgentPendingActionDraft[] = [];
      const reasoningSteps: Array<{ step: number; text: string }> = [];
      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalCachedTokens = 0;
      let lengthTruncatedRetries = 0;
      let lastFinishReason = 'stop';
      let disableToolsForRetry = false;
      let maxTokensOverride: number | undefined;
      let finalReply = '';

      for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
        const activeTools = disableToolsForRetry
          ? []
          : registry.getActiveTools(loadedExtraDomains).map((t) => t.definition);
        disableToolsForRetry = false;

        const stepResult = await callOpenAiCompatibleStep({
          providerPreset,
          baseUrl,
          apiKey: apiKey!,
          model,
          messages,
          tools: activeTools,
          maxTokens: maxTokensOverride,
          stream: settings.ai?.enableStreaming !== false,
          fetchImpl: deps.fetchImpl,
          onTextDelta: (chunk) => emitEvent(onStream, runId, 'text-delta', chunk, step),
          onReasoningDelta: (chunk) => emitEvent(onStream, runId, 'reasoning-delta', chunk, step),
        });
        maxTokensOverride = undefined;

        if (!stepResult.ok) {
          emitEvent(onStream, runId, 'error', stepResult.error?.message ?? '模型调用失败', step);
          return {
            ok: false,
            status: 'error',
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            route: perception.route,
            emotionLevel: perception.emotionLevel,
            circadianWindow: perception.circadianWindow,
            replyText: stepResult.error?.message ?? '模型调用失败，请稍后重试。',
            toolTrace,
            usageSummary: {
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              cachedInputTokens: totalCachedTokens,
              steps: step + 1,
              durationMs: 12,
            },
            error: stepResult.error
              ? {
                  code: stepResult.error.code,
                  message: stepResult.error.message,
                  retryable: stepResult.error.retryable,
                  statusCode: stepResult.error.statusCode,
                }
              : { code: 'unknown', message: '模型调用失败', retryable: true },
          };
        }

        totalPromptTokens += stepResult.usage.promptTokens;
        totalCompletionTokens += stepResult.usage.completionTokens;
        totalCachedTokens += stepResult.usage.cachedInputTokens;
        lastFinishReason = stepResult.finishReason;
        if (stepResult.reasoning.trim()) {
          reasoningSteps.push({ step, text: stepResult.reasoning.trim() });
        }

        if (stepResult.toolCalls.length === 0) {
          // ISS-058：思考耗尽 max_tokens 导致正文为空且 finish_reason === 'length' 时自动抬高至 8192 重试一次
          if (!stepResult.text.trim() && stepResult.finishReason === 'length' && lengthTruncatedRetries < 1) {
            lengthTruncatedRetries += 1;
            maxTokensOverride = THINKING_AGENT_STEP_MAX_TOKENS;
            disableToolsForRetry = true;
            messages.push({
              role: 'user',
              content: '上一轮思考达到了单次长度上限，请直接用简洁简体中文给出最终答复，不要再调用工具。',
            });
            continue;
          }
          const clean = stripInternalToolMarkup(stepResult.text);
          finalReply =
            stepResult.finishReason === 'length' && clean
              ? `${clean}\n\n（以上回答因达到单次输出长度上限而被截断，你可以回复“继续”让我接着写完。）`
              : clean || '已完成当前步骤，如有需要请继续告诉我。';
          break;
        }

        messages.push({
          role: 'assistant',
          content: stepResult.text,
          ...(stepResult.reasoning.trim() ? { reasoningContent: stepResult.reasoning.trim() } : {}),
          toolCalls: stepResult.toolCalls,
        });

        for (const call of stepResult.toolCalls) {
          emitEvent(onStream, runId, 'tool-call-start', call.name, step);
          if (call.parseError || !call.argumentsParsed) {
            const msg = `参数解析失败：${call.parseError ?? '非合法 JSON 对象'}`;
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'read',
              status: 'failed',
              argumentSummary: call.argumentsRaw.slice(0, 100),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ error: msg }) });
            continue;
          }

          const registered = registry.getTool(call.name);
          const args = call.argumentsParsed;
          const riskTier = classifyWriteRisk({
            toolName: call.name,
            args,
            allowWellnessWrites: settings.ai?.allowWellnessWrites,
            autoLowRiskWrites: settings.ai?.autoLowRiskWrites,
          });

          if (riskTier === 'tier_c') {
            const msg = '该操作涉及永久删除、清空全库或高敏密钥，已被安全门禁永久禁止。';
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'tier_c',
              status: 'blocked',
              argumentSummary: summarizeArgs(args),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }

          if (!registered) {
            const msg = `未找到工具「${call.name}」。如需低频工具，请先调用 tools.load_extra。`;
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'failed',
              argumentSummary: summarizeArgs(args),
              errorMessage: msg,
              durationMs: 1,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ error: msg }) });
            continue;
          }

          if (isLocalRecordsReadBlocked(call.name, settings)) {
            const msg = '当前已关闭「读取本地记录」权限开关。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(args), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }
          if (isWellnessWriteTool(call.name) && settings.ai?.allowWellnessWrites === false) {
            const msg = '当前已关闭「允许 AI 写入健康记录」开关。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(args), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }
          if (isNotesWriteTool(call.name) && settings.ai?.notesReadOnly === true) {
            const msg = '当前已开启「笔记只读」模式，无法写入笔记。';
            toolTrace.push({ toolCallId: call.id, toolName: call.name, step, riskTier, status: 'blocked', argumentSummary: summarizeArgs(args), errorMessage: msg, durationMs: 1 });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, message: msg }) });
            continue;
          }

          if (riskTier === 'tier_b') {
            const refs = buildExpectedVersionRefsForTool(call.name, args, perception.logicalToday);
            const expectedVersions = await captureVersionsWithNotesAndMemory(refs);
            const idempotencyKey = computeIdempotencyKey(runId, call.id, call.name, args);
            const draft: AgentPendingActionDraft = {
              toolCallId: call.id,
              toolName: call.name,
              riskTier: 'tier_b',
              label: buildToolLabel(call.name),
              summary: buildPendingSummary(call.name, args),
              args,
              expectedVersions,
              idempotencyKey,
            };
            pendingActions.push(draft);
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier: 'tier_b',
              status: 'awaiting_approval',
              argumentSummary: summarizeArgs(args),
              resultSummary: '已生成待确认审批卡',
              durationMs: 2,
            });
            emitEvent(onStream, runId, 'proposal-created', JSON.stringify(draft), step);
            continue;
          }

          const ctx = await createToolContext(
            input.sessionId,
            runId,
            call.id,
            perception.logicalToday,
            loadedExtraDomains,
            settings,
          );
          const outcome = await registered.execute(args, ctx);
          if (outcome.kind === 'ok') {
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'succeeded',
              argumentSummary: summarizeArgs(args),
              resultSummary: outcome.summary,
              ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
              durationMs: 3,
            });
            emitEvent(onStream, runId, 'tool-call-result', outcome.summary, step);
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify(outcome.data) });
          } else {
            toolTrace.push({
              toolCallId: call.id,
              toolName: call.name,
              step,
              riskTier,
              status: 'blocked',
              argumentSummary: summarizeArgs(args),
              errorCode: outcome.code,
              errorMessage: outcome.message,
              durationMs: 2,
            });
            messages.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content: JSON.stringify({ blocked: true, code: outcome.code, message: outcome.message }) });
          }
        }

        if (pendingActions.length > 0) {
          const expiresAt = addMsToIso(nowIso, PENDING_RUN_TTL_MS);
          await internals.aiMemory.savePendingRun({
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            stateJson: { pendingActions },
            expectedVersions: pendingActions.flatMap((a) => a.expectedVersions),
            idempotencyKey: pendingActions[0].idempotencyKey,
            status: 'awaiting_approval',
            expiresAt,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          internals.emitChange('memory', runId);
          finalReply =
            stripInternalToolMarkup(stepResult.text)
            || `已准备好 ${pendingActions.length} 项待确认操作，请在确认卡核对或修改字段后提交。`;
          emitEvent(onStream, runId, 'done', '', step);
          return {
            ok: true,
            status: 'awaiting_approval',
            runId,
            sessionId: input.sessionId,
            assistantMessageId,
            route: perception.route,
            emotionLevel: perception.emotionLevel,
            circadianWindow: perception.circadianWindow,
            replyText: finalReply,
            ...(reasoningSteps.length > 0 ? { reasoning: reasoningSteps.map((s) => s.text).join('\n'), reasoningSteps } : {}),
            toolTrace,
            pendingActions,
            pendingExpiresAt: expiresAt,
            usageSummary: {
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              cachedInputTokens: totalCachedTokens,
              steps: step + 1,
              durationMs: 15,
            },
            diagnostics: {
              xmlFallbackSteps: 0,
              salvagedTextToolCallSteps: 0,
              lengthTruncatedRetries,
              lastFinishReason,
            },
          };
        }
      }

      if (!finalReply) {
        finalReply = '已完成多步处理。如需继续调整，请告诉我下一步安排。';
      }
      if (!input.incognito) {
        chatHistory.push({ sessionId: input.sessionId, role: 'user', content: input.input, createdAt: nowIso });
        chatHistory.push({ sessionId: input.sessionId, role: 'assistant', content: finalReply, createdAt: nowIso });
      }
      emitEvent(onStream, runId, 'done', '', MAX_AGENT_STEPS);
      return {
        ok: true,
        status: 'completed',
        runId,
        sessionId: input.sessionId,
        assistantMessageId,
        route: perception.route,
        emotionLevel: perception.emotionLevel,
        circadianWindow: perception.circadianWindow,
        replyText: finalReply,
        ...(reasoningSteps.length > 0 ? { reasoning: reasoningSteps.map((s) => s.text).join('\n'), reasoningSteps } : {}),
        toolTrace,
        usageSummary: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          cachedInputTokens: totalCachedTokens,
          steps: Math.max(1, reasoningSteps.length),
          durationMs: 15,
        },
        diagnostics: {
          xmlFallbackSteps: 0,
          salvagedTextToolCallSteps: 0,
          lengthTruncatedRetries,
          lastFinishReason,
        },
      };
    },

    async resumePending(input: MobileAgentResumeInput, onStream) {
      const nowIso = makeNowIso();
      const pendingRun = await internals.aiMemory.getPendingRun(input.runId);
      if (!pendingRun) {
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: '',
          assistantMessageId: '',
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText: '未找到该待审批记录，可能已被处理或过期。',
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
          error: { code: 'not_found', message: '未找到待审批运行记录', retryable: false },
        };
      }
      if (pendingRun.status !== 'awaiting_approval') {
        return {
          ok: false,
          status: 'error',
          runId: input.runId,
          sessionId: pendingRun.sessionId,
          assistantMessageId: pendingRun.assistantMessageId,
          route: 'agent_loop',
          emotionLevel: 'neutral',
          circadianWindow: 'midday',
          replyText: `该审批单当前状态为 ${pendingRun.status}，无法重复执行。`,
          toolTrace: [],
          usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
          error: { code: 'status_mismatch', message: '该审批单已处理过', retryable: false },
        };
      }

      const actions = parsePendingActionsFromStateJson(pendingRun.stateJson);
      const approvedSet = new Set(input.approvedToolCallIds);
      const selectedActions = actions.filter((a) => approvedSet.has(a.toolCallId));
      const settings = await internals.collections.getSettings();
      const toolTrace: AgentToolTraceItem[] = [];
      const summaries: string[] = [];

      for (const action of selectedActions) {
        const alreadyCommitted = await internals.aiMemory.hasIdempotencyKey(action.idempotencyKey, nowIso);
        if (alreadyCommitted) {
          summaries.push(`「${action.summary}」此前已执行过，已跳过重复写入。`);
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 0,
            riskTier: 'tier_b',
            status: 'succeeded',
            fromCache: true,
            argumentSummary: summarizeArgs(action.args),
            resultSummary: '幂等拦截：跳过重复写入',
            durationMs: 1,
          });
          continue;
        }

        const snapshot = await internals.collections.getSnapshot();
        const occCheck = await verifyExpectedVersions({
          snapshot,
          expectedVersions: action.expectedVersions,
          readNoteContentHash: async (notePath) => (await internals.notesFs.readNote(notePath))?.sha256 ?? null,
          readMemoryVersion: async (memId) => {
            const mem = await internals.aiMemory.getMemoryItem(memId, { includeDeleted: true });
            return mem ? { updatedAt: mem.lastConfirmedAt, contentHash: `${mem.title}::${mem.content}` } : null;
          },
        });
        if (!occCheck.ok) {
          const msg = `审批期间原数据已被改动（${occCheck.conflicts.map((c) => c.collection).join('、')}），已拦截写入以防覆盖最新内容。`;
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 0,
            riskTier: 'tier_b',
            status: 'blocked',
            argumentSummary: summarizeArgs(action.args),
            errorCode: 'occ_conflict',
            errorMessage: msg,
            durationMs: 2,
          });
          return {
            ok: false,
            status: 'error',
            runId: input.runId,
            sessionId: pendingRun.sessionId,
            assistantMessageId: pendingRun.assistantMessageId,
            route: 'agent_loop',
            emotionLevel: 'neutral',
            circadianWindow: 'midday',
            replyText: msg,
            toolTrace,
            committedMutations: summaries.length > 0,
            usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 3 },
            error: { code: 'occ_conflict', message: msg, retryable: false },
          };
        }

        const edited = input.modifiedArgsByToolCallId?.[action.toolCallId];
        const finalArgs = edited ? applyModifiedArgs(action.args, edited, action.toolName) : action.args;
        const tool = registry.getTool(action.toolName);
        if (!tool) {
          summaries.push(`未找到工具 ${action.toolName}，已跳过。`);
          continue;
        }
        const ctx = await createToolContext(
          pendingRun.sessionId,
          input.runId,
          action.toolCallId,
          anchorDate,
          new Set<string>(),
          settings,
        );
        const outcome = await tool.execute(finalArgs, ctx);
        if (outcome.kind === 'ok') {
          await internals.aiMemory.recordIdempotencyKey({
            key: action.idempotencyKey,
            runId: input.runId,
            toolCallId: action.toolCallId,
            nowIso,
          });
          summaries.push(outcome.summary);
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 0,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: summarizeArgs(finalArgs),
            resultSummary: outcome.summary,
            ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
            durationMs: 4,
          });
          emitEvent(onStream, input.runId, 'tool-call-result', outcome.summary, 0);
        } else {
          summaries.push(outcome.message);
          toolTrace.push({
            toolCallId: action.toolCallId,
            toolName: action.toolName,
            step: 0,
            riskTier: 'tier_b',
            status: 'blocked',
            argumentSummary: summarizeArgs(finalArgs),
            errorCode: outcome.code,
            errorMessage: outcome.message,
            durationMs: 2,
          });
        }
      }

      await internals.aiMemory.transitionPendingRunStatus(
        input.runId,
        'awaiting_approval',
        'resumed',
        nowIso,
      );
      internals.emitChange('memory', input.runId);
      const replyText = summaries.length > 0 ? summaries.join('\n') : '未勾选任何待执行项，本次未写入数据。';
      emitEvent(onStream, input.runId, 'text-delta', replyText, 0);
      emitEvent(onStream, input.runId, 'done', '', 0);
      return {
        ok: true,
        status: 'completed',
        runId: input.runId,
        sessionId: pendingRun.sessionId,
        assistantMessageId: pendingRun.assistantMessageId,
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'midday',
        replyText,
        toolTrace,
        committedMutations: summaries.length > 0,
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 5 },
      };
    },

    async rejectPending(runId, _reason) {
      const nowIso = makeNowIso();
      const transition = await internals.aiMemory.transitionPendingRunStatus(
        runId,
        'awaiting_approval',
        'rejected',
        nowIso,
      );
      internals.emitChange('memory', runId);
      if (!transition.ok) {
        return { ok: false, message: '未找到该待审批记录或状态已变更。' };
      }
      return { ok: true, message: '已取消本次待确认写入，未改动你的本地记录。' };
    },

    async undoAction(undoToken, force) {
      return undoEngine.undo(undoToken, force);
    },

    async listPendingRuns(sessionId) {
      const records = await internals.aiMemory.listPendingRuns(sessionId, makeNowIso());
      return records
        .filter((r) => r.status === 'awaiting_approval')
        .map<AgentPendingRunSummary>((r) => ({
          runId: r.runId,
          sessionId: r.sessionId,
          assistantMessageId: r.assistantMessageId,
          status: r.status,
          pendingActions: parsePendingActionsFromStateJson(r.stateJson),
          expiresAt: r.expiresAt,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }));
    },

    async getMemoryCenterSnapshot(query): Promise<AgentMemoryCenterSnapshot> {
      return buildMemoryCenterSnapshot(internals.aiMemory, anchorDate, makeNowIso(), query);
    },

    async upsertProfileField(
      req: ProfileFieldUpsertRequest,
    ): Promise<{ ok: boolean; field?: UserProfileFieldView }> {
      const outcome = await applyGuardedProfileMutation(internals.aiMemory, {
        fieldKey: req.fieldKey,
        category: req.category,
        label: req.label,
        proposedValue: req.valueText,
        rationale: '用户在记忆中心手动更新',
        evidenceRefs: [],
        actor: 'user',
        lock: req.lock,
        nowIso: makeNowIso(),
      });
      if (outcome.kind === 'blocked') {
        return { ok: false };
      }
      if (outcome.kind === 'updated') {
        if (req.privacyLevel) {
          const updated = await internals.aiMemory.upsertProfileField({
            fieldKey: req.fieldKey,
            category: req.category,
            label: req.label,
            valueText: req.valueText,
            actor: 'user',
            authority: req.lock ? 'user_locked' : outcome.result.field.authority,
            privacyLevel: req.privacyLevel,
            nowIso: makeNowIso(),
          });
          internals.emitChange('memory', req.fieldKey);
          return { ok: updated.ok, field: updated.field };
        }
        internals.emitChange('memory', req.fieldKey);
        return { ok: outcome.result.ok, field: outcome.result.field };
      }
      return { ok: true };
    },

    async setProfileFieldLock(fieldKey, locked) {
      const updated = await internals.aiMemory.setProfileFieldLock(fieldKey, locked, makeNowIso());
      internals.emitChange('memory', fieldKey);
      return { ok: Boolean(updated) };
    },

    async resolveProfileProposal(proposalId, decision, editedValue) {
      const res = await internals.aiMemory.resolveProfileProposal(proposalId, decision, {
        nowIso: makeNowIso(),
        editedValueText: editedValue,
      });
      internals.emitChange('memory', proposalId);
      return { ok: res.ok };
    },

    async updateMemoryItem(id, patch: { title?: string; content?: string; pinned?: boolean; status?: MemoryStatus }) {
      const updated = await internals.aiMemory.updateMemoryItem(id, {
        ...patch,
        actor: 'user',
        nowIso: makeNowIso(),
      });
      internals.emitChange('memory', id);
      return { ok: Boolean(updated) };
    },

    async forgetMemoryItem(id) {
      const ok = await internals.aiMemory.forgetMemoryItem(id, {
        soft: true,
        actor: 'user',
        reason: 'memory_center_forget',
        nowIso: makeNowIso(),
      });
      internals.emitChange('memory', id);
      return { ok };
    },

    async correlatePatterns(days): Promise<MobileCorrelationReport> {
      const snapshot = await internals.collections.getSnapshot();
      return computeMobileCorrelationReport(snapshot, anchorDate, days);
    },

    async getEnergyBudget(date): Promise<MobileEnergyBudget> {
      const snapshot = await internals.collections.getSnapshot();
      return computeEnergyBudgetForDate(snapshot, date || anchorDate);
    },
  };
}
