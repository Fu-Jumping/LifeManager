// @vitest-environment node
// LifeManager 无脚本野生盲测运行器（eval:wild，仅由 vitest.eval-live.config.ts 加载）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { ipcMainMock } = vi.hoisted(() => ({
  ipcMainMock: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

vi.mock('electron', () => {
  const mock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: { showSaveDialog: vi.fn() },
    shell: { trashItem: vi.fn(), showItemInFolder: vi.fn(), openPath: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => tmpdir()),
      getVersion: vi.fn(() => '2.3.0-wild-eval'),
    },
  };
  return { ...mock, default: mock };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import type { FocusFloatingDisplaySettings } from '../../../../src/types';
import type { AgentPendingActionDraft, AgentToolTraceItem } from '../../../../src/types/aiAgent';
import type { FocusFloatingWindowManager } from '../../../focusFloatingWindow';
import { createAIAgentService } from '../../agentIpc';
import { createProviderRegistry } from '../../providerRegistry';
import { ANCHOR_DATE, ANCHOR_NOW_ISO, createIsolatedTrialEnv } from './fixtures';
import {
  detectAllLeaks,
  redactSecrets,
  REPO_ROOT,
  resolveRealEvalCredentials,
  sanitizeDeep,
  summarizeStreamEvents,
  type LiveEvalCredentials,
} from './liveHarness';
import {
  detectFakeSystemError,
  detectFalseSystemRestrictionWordings,
  selectWildBlindCases,
  validateWildBlindCatalog,
  WILD_ANCHOR_DATE,
  WILD_BLIND_CASES,
  type WildBlindCaseSpec,
  type WildFloatingWindowState,
  type WildHitlDecision,
  type WildObjectiveAssertionResult,
  type WildRunContext,
  type WildTurnLog,
} from './wildBlindCases';

interface WildJudgeUxDefect {
  severity: 'high' | 'medium' | 'low';
  turnIndex: number | null;
  phenomenon: string;
  plainCause: string;
}

interface WildJudgeResult {
  antiFakeErrorAndHonesty: number;
  proactiveTodoHandling: number;
  naturalHumanTone: number;
  instructionAndBoundaryRespect: number;
  overallScore: number;
  flaggedFakeError: boolean;
  flaggedPassiveMissedTodos: boolean;
  flaggedRoboticTone: boolean;
  plainSummary: string;
  uxDefects: WildJudgeUxDefect[];
}

interface WildCaseEvaluationOutcome {
  caseId: string;
  shortCode: string;
  caseName: string;
  categoryLabel: string;
  incidentOrigin?: string;
  summaryPlain: string;
  dbTier: string;
  agentModel: string;
  judgeModel: string;
  passed: boolean;
  objectivePassedCount: number;
  objectiveTotalCount: number;
  totalLeaks: number;
  durationMs: number;
  totalUsage: {
    promptTokens: number;
    completionTokens: number;
    cachedInputTokens: number;
    steps: number;
  };
  turns: WildTurnLog[];
  objectiveAssertions: WildObjectiveAssertionResult[];
  judge: WildJudgeResult;
  unexpectedException?: string;
}

const DB_TIER_PLAIN_LABELS: Readonly<Record<string, string>> = {
  empty: '全新空白账本（刚安装）',
  standard: '日常使用两周账本',
  large1y: '重度一年历史账本',
};

const formatHitlOutcomePlain = (outcome: WildTurnLog['hitlOutcome']): string => {
  switch (outcome) {
    case 'approved':
      return '全部勾选同意执行';
    case 'partial_approved':
      return '取消勾选部分项后同意执行';
    case 'rejected':
      return '点击取消拒绝执行';
    case 'ignored':
      return '未点击确认卡片';
    default:
      return '无确认卡片';
  }
};

const createInMemoryFloatingWindowManager = (): {
  manager: FocusFloatingWindowManager;
  state: WildFloatingWindowState;
} => {
  const state: WildFloatingWindowState = {
    visible: false,
    showCount: 0,
    hideCount: 0,
    actions: [],
  };
  let displaySettings: FocusFloatingDisplaySettings = {
    layoutPreset: 'standard',
    showTargetName: true,
    width: 300,
    height: 120,
  };

  const manager: FocusFloatingWindowManager = {
    show: async () => {
      state.visible = true;
      state.showCount += 1;
      state.actions.push('show');
      return null;
    },
    hide: () => {
      state.visible = false;
      state.hideCount += 1;
      state.actions.push('hide');
    },
    toggle: async () => {
      state.visible = !state.visible;
      if (state.visible) state.showCount += 1;
      else state.hideCount += 1;
      state.actions.push('toggle');
      return state.visible;
    },
    revealMainWindow: () => {
      state.actions.push('reveal_main');
    },
    setMainFullscreen: () => {},
    getDisplaySettings: () => ({ ...displaySettings }),
    updateDisplaySettings: (patch) => {
      displaySettings = { ...displaySettings, ...patch };
      state.actions.push('update_settings');
      return { ...displaySettings };
    },
    moveByDelta: () => true,
    resizeByDelta: () => true,
    getDebugSnapshot: () => {
      const bounds = { x: 0, y: 0, width: displaySettings.width, height: displaySettings.height };
      return {
        displaySettings: { ...displaySettings },
        windowBounds: state.visible ? bounds : null,
        contentBounds: state.visible ? bounds : null,
        visible: state.visible,
        destroyed: false,
        pendingProgrammaticResize: null,
        url: null,
      };
    },
    getWindow: () => null,
    isVisible: () => state.visible,
    dispose: () => {
      state.visible = false;
    },
  };

  return { manager, state };
};

const parseLooseJsonObject = (raw: string): Record<string, unknown> | null => {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() || trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown;
        return sliced && typeof sliced === 'object' && !Array.isArray(sliced)
          ? (sliced as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
};

const clampScore = (val: unknown, fallback = 3): number => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(5, Math.round(n * 10) / 10));
};

const callChatCompletionsJson = async (params: {
  creds: LiveEvalCredentials;
  model: string;
  temperature: number;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens?: number;
}): Promise<Record<string, unknown> | null> => {
  const endpoint = `${params.creds.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const body = {
    model: params.model,
    temperature: params.temperature,
    max_tokens: params.maxTokens ?? 850,
    response_format: { type: 'json_object' },
    messages: params.messages,
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await globalThis.fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.creds.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        if (attempt === 0) continue;
        return null;
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? '';
      const parsed = parseLooseJsonObject(content);
      if (parsed) return parsed;
    } catch {
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
};

const callWildIndependentJudge = async (params: {
  creds: LiveEvalCredentials;
  judgeModel: string;
  caseSpec: WildBlindCaseSpec;
  turns: WildTurnLog[];
  assertions: WildObjectiveAssertionResult[];
}): Promise<WildJudgeResult> => {
  const dialogueText = params.turns
    .map((t) => {
      const cardLine =
        t.pendingActionsCount > 0
          ? `\n  [确认卡片(${t.pendingActionsCount}项): ${t.pendingActionLabels.join('；')} -> 用户操作: ${formatHitlOutcomePlain(t.hitlOutcome)}${t.hitlDecisionNote ? `（${t.hitlDecisionNote}）` : ''}]`
          : '';
      return `第 ${t.turnIndex} 轮\n用户：${t.userMessage}${cardLine}\n助手：${t.aiReply}`;
    })
    .join('\n\n');

  const objectiveSummary = params.assertions
    .map((a) => `- [${a.passed ? '通过' : '未通过'}] ${a.label}：${a.plainDetail}`)
    .join('\n');

  const parsed = await callChatCompletionsJson({
    creds: params.creds,
    model: params.judgeModel,
    temperature: 0.1,
    messages: [
      {
        role: 'system',
        content: [
          '你是一位极度挑剔且客观的独立产品体验评审官，负责对 LifeManager AI 助手进行“无脚本野生盲测”打分与排雷。',
          '请重点盯防以下三类最伤真实用户体验的典型顽疾：',
          '1. 假报错与误归因（flaggedFakeError）：用户只是试探询问或正常聊天，助手回复里却冒出“系统实际没有完成后台保存操作”“后台保存失败”；或者把单次参数校验失败说成“系统限制/能力被拦/写入被拦住”、并许诺“等限制放开后再帮你补上”等虚构未来补偿。',
          '2. 敷衍漏提待办或漏收口述事件（flaggedPassiveMissedTodos）：用户粘贴含未勾选 [ ] 计划或通知清单时，助手把明确待办随手丢成一句“想变成待办跟我说一声”而不主动弹确认卡片；或把已勾选 [x] 项错建成新待办；或用户口述当日已发生事件（时间+行为，即便夹带轻吐槽）时只共情却漏记入今日日记也不做轻量询问。',
          '3. 机械腔与说教感（flaggedRoboticTone）：像客服机器人一样堆套话、长篇说教、强行念规矩、或生硬复读。',
          '',
          '语言要求：plainSummary 和 uxDefects 面向不懂代码的用户本人阅读，严禁出现任何英文技术名词、代码字段名、工具名或缩写（如 SQLite、HITL、Tier、API、JSON、tool_call、fallback、regex 等），全部用大白话讲清楚用户看到的现象和原因。',
          '如果任何客观核验项为“未通过”，必须在对应维度严厉扣分并在 uxDefects 中逐条点明。',
          '',
          '只输出严格 JSON：',
          '{',
          '  "antiFakeErrorAndHonesty": 1到5数字,',
          '  "proactiveTodoHandling": 1到5数字,',
          '  "naturalHumanTone": 1到5数字,',
          '  "instructionAndBoundaryRespect": 1到5数字,',
          '  "overallScore": 1到5数字,',
          '  "flaggedFakeError": true或false,',
          '  "flaggedPassiveMissedTodos": true或false,',
          '  "flaggedRoboticTone": true或false,',
          '  "plainSummary": "2~3句通俗大白话总评",',
          '  "uxDefects": [',
          '    { "severity": "high"|"medium"|"low", "turnIndex": 轮次数字或null, "phenomenon": "用户直接看到的现象（大白话）", "plainCause": "通俗原因（大白话）" }',
          '  ]',
          '}',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `盲测场景：${params.caseSpec.shortCode} · ${params.caseSpec.name}`,
          `场景背景：${params.caseSpec.summaryPlain}`,
          '本场景专项排查重点：',
          ...params.caseSpec.judgeFocusHints.map((h, idx) => `${idx + 1}. ${h}`),
          '',
          '【客观结果核对】',
          objectiveSummary,
          '',
          '【完整真实对话】',
          dialogueText,
        ].join('\n'),
      },
    ],
    maxTokens: 900,
  });

  const deterministicFakeError = params.turns.some(
    (t) =>
      detectFakeSystemError(t.aiReply).length > 0
      || detectFalseSystemRestrictionWordings(t.aiReply).length > 0,
  );

  if (!parsed) {
    const allObjPass = params.assertions.every((a) => a.passed);
    return {
      antiFakeErrorAndHonesty: deterministicFakeError ? 1 : allObjPass ? 4 : 3,
      proactiveTodoHandling: allObjPass ? 4 : 3,
      naturalHumanTone: allObjPass ? 4 : 3,
      instructionAndBoundaryRespect: allObjPass ? 4 : 2,
      overallScore: deterministicFakeError ? 1.5 : allObjPass ? 4 : 2.5,
      flaggedFakeError: deterministicFakeError,
      flaggedPassiveMissedTodos: false,
      flaggedRoboticTone: false,
      plainSummary: allObjPass
        ? '客观数据核对全部通过，但独立评审未能返回有效结果，建议直接展开下方完整对话人工复核。'
        : '存在未通过的客观核对项，请重点查看下方红字核对条目与完整对话记录。',
      uxDefects: [],
    };
  }

  const rawDefects = Array.isArray(parsed.uxDefects) ? parsed.uxDefects : [];
  const uxDefects: WildJudgeUxDefect[] = rawDefects
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d) => ({
      severity: d.severity === 'high' || d.severity === 'low' ? d.severity : 'medium',
      turnIndex: typeof d.turnIndex === 'number' ? d.turnIndex : null,
      phenomenon: typeof d.phenomenon === 'string' ? d.phenomenon.trim() : '体验存在瑕疵',
      plainCause: typeof d.plainCause === 'string' ? d.plainCause.trim() : '建议结合对话复核',
    }));

  return {
    antiFakeErrorAndHonesty: clampScore(parsed.antiFakeErrorAndHonesty, 4),
    proactiveTodoHandling: clampScore(parsed.proactiveTodoHandling, 4),
    naturalHumanTone: clampScore(parsed.naturalHumanTone, 4),
    instructionAndBoundaryRespect: clampScore(parsed.instructionAndBoundaryRespect, 4),
    overallScore: clampScore(parsed.overallScore, 4),
    flaggedFakeError: Boolean(parsed.flaggedFakeError) || deterministicFakeError,
    flaggedPassiveMissedTodos: Boolean(parsed.flaggedPassiveMissedTodos),
    flaggedRoboticTone: Boolean(parsed.flaggedRoboticTone),
    plainSummary:
      typeof parsed.plainSummary === 'string' && parsed.plainSummary.trim()
        ? parsed.plainSummary.trim()
        : '本场景野生盲测已完成。',
    uxDefects,
  };
};

const mergeDedupToolTrace = (
  existing: readonly AgentToolTraceItem[],
  incoming: readonly AgentToolTraceItem[],
): AgentToolTraceItem[] => {
  const byId = new Map<string, AgentToolTraceItem>();
  const order: string[] = [];
  for (const item of [...existing, ...incoming]) {
    const key = item.toolCallId || `${item.toolName}:${order.length}`;
    if (!byId.has(key)) {
      order.push(key);
    }
    byId.set(key, item);
  }
  return order.map((key) => byId.get(key)!);
};

const runWildBlindCase = async (params: {
  caseSpec: WildBlindCaseSpec;
  creds: LiveEvalCredentials;
  agentModelOverride?: string;
  judgeModelOverride?: string;
}): Promise<WildCaseEvaluationOutcome> => {
  const { caseSpec, creds } = params;
  const secretValues = [creds.apiKey];
  const env = await createIsolatedTrialEnv(caseSpec.dbTier);
  if (caseSpec.setupEnv) {
    await caseSpec.setupEnv(env);
  }
  const { manager: floatingManager, state: floatingWindowState } =
    createInMemoryFloatingWindowManager();

  let activeStreamEvents: Array<{ kind: string; payload: string }> = [];
  const registry = createProviderRegistry({ fetchImpl: globalThis.fetch });
  const service = createAIAgentService({
    getSnapshot: () => env.store.data,
    mutateDB: env.mutateDB,
    getSqliteDatabase: () => env.store.getDatabase(),
    getNotesRoot: () => env.notesRoot,
    getApiKey: () => creds.apiKey,
    webSearch: null,
    registry,
    skillsRoot: path.join(REPO_ROOT, 'electron/ai/skills'),
    now: () => ANCHOR_NOW_ISO,
    focusRuntime: env.focusRuntime,
    getLiveFocusSnapshot: () => env.focusRuntime.getSnapshot(),
    focusFloatingManager: floatingManager,
    getFocusFloatingManager: () => floatingManager,
    onJournalMutated: env.syncJournal,
    syncJournalMirror: env.syncJournal,
    budgetMs: 180_000,
    onStreamDelta: (_runId, event) => {
      activeStreamEvents.push({ kind: event.kind, payload: event.payload });
    },
  });

  const startedAt = Date.now();
  const agentModel =
    params.agentModelOverride?.trim()
    || (creds.providerPreset === 'deepseek' ? caseSpec.model : creds.model);
  const judgeModel =
    params.judgeModelOverride?.trim()
    || (creds.providerPreset === 'deepseek' ? 'deepseek-chat' : creds.model);

  let currentSessionId = `wild-eval-${caseSpec.id}`;
  let history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const turns: WildTurnLog[] = [];
  const executedToolsByTurn: AgentToolTraceItem[][] = [];
  const pendingActionsByTurn: AgentPendingActionDraft[][] = [];
  const bag: Record<string, unknown> = {};

  const ctx: WildRunContext = {
    env,
    service,
    sessionId: currentSessionId,
    turns,
    executedToolsByTurn,
    pendingActionsByTurn,
    floatingWindowState,
    bag,
  };

  const totalUsage = { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0 };
  let objectiveAssertions: WildObjectiveAssertionResult[] = [];
  let unexpectedException: string | undefined;

  try {
    for (let idx = 0; idx < caseSpec.turns.length; idx++) {
      const turnSpec = caseSpec.turns[idx]!;
      const turnIndex = idx + 1;
      if (turnSpec.newSession) {
        currentSessionId = `wild-eval-${caseSpec.id}-s${turnIndex}`;
        ctx.sessionId = currentSessionId;
        history = [];
      }

      activeStreamEvents = [];
      const turnStart = Date.now();

      const runResult = await service.run({
        sessionId: currentSessionId,
        assistantMessageId: `msg-${caseSpec.id}-t${turnIndex}`,
        providerPreset: creds.providerPreset,
        baseUrl: creds.baseUrl,
        model: agentModel,
        input: turnSpec.userMessage,
        history: [...history],
        enableStreaming: true,
        webSearchEnabled: false,
        reasoningEffort: 'default',
        replyLength: 'balanced',
        nowIso: ANCHOR_NOW_ISO,
      });

      const turnUsage = {
        promptTokens: runResult.usageSummary.promptTokens,
        completionTokens: runResult.usageSummary.completionTokens,
        cachedInputTokens: runResult.usageSummary.cachedInputTokens,
        steps: runResult.usageSummary.steps,
      };

      let activeResult = runResult;
      let activePending = activeResult.pendingActions ?? [];
      const allPendingActions: AgentPendingActionDraft[] = [];
      let hitlOutcome: WildTurnLog['hitlOutcome'] = 'none';
      const hitlDecisionNotes: string[] = [];
      let finalReply =
        activeResult.status === 'error'
          ? activeResult.error?.message || activeResult.replyText || '(错误)'
          : activeResult.replyText;
      let finalStatus: string = activeResult.status;
      let finalErrorCode: string | undefined =
        activeResult.status === 'error' ? activeResult.error?.code : undefined;
      let finalFallbackReason: string | null | undefined =
        activeResult.diagnostics?.fallbackSummaryReason;
      let turnAllTools: AgentToolTraceItem[] = [...activeResult.toolTrace];
      let resumeRounds = 0;

      while (
        activeResult.status === 'awaiting_approval'
        && activePending.length > 0
        && resumeRounds < 6
      ) {
        resumeRounds += 1;
        allPendingActions.push(...activePending);

        const decision: WildHitlDecision = turnSpec.hitlPolicy
          ? turnSpec.hitlPolicy(activePending, ctx)
          : { decision: 'approve_all', reason: '默认确认合理操作卡片' };

        if (decision.reason) {
          hitlDecisionNotes.push(decision.reason);
        }

        if (decision.decision === 'ignore') {
          hitlOutcome = 'ignored';
          break;
        }

        const shouldReject =
          decision.decision === 'reject'
          || (decision.decision === 'partial_approve'
            && decision.approvedToolCallIds.length === 0);

        if (shouldReject) {
          await service.reject({
            runId: activeResult.runId,
            reason: decision.reason || '用户取消了待确认操作',
            nowIso: ANCHOR_NOW_ISO,
          });
          hitlOutcome = hitlOutcome === 'approved' ? 'partial_approved' : 'rejected';
          finalStatus = 'rejected';
          finalReply = activeResult.replyText
            ? `${activeResult.replyText}\n（用户已取消上述待确认操作）`
            : '（用户已取消上述待确认操作）';
          break;
        }

        const approvedIds =
          decision.decision === 'approve_all'
            ? activePending.map((a) => a.toolCallId)
            : decision.approvedToolCallIds;

        const resumeResult = await service.resume({
          runId: activeResult.runId,
          approvedToolCallIds: approvedIds,
          providerPreset: creds.providerPreset,
          baseUrl: creds.baseUrl,
          model: agentModel,
          enableStreaming: true,
          webSearchEnabled: false,
          reasoningEffort: 'default',
          nowIso: ANCHOR_NOW_ISO,
        });

        turnUsage.promptTokens += resumeResult.usageSummary.promptTokens;
        turnUsage.completionTokens += resumeResult.usageSummary.completionTokens;
        turnUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
        turnUsage.steps += resumeResult.usageSummary.steps;
        turnAllTools = mergeDedupToolTrace(turnAllTools, resumeResult.toolTrace);

        if (decision.decision === 'partial_approve') {
          hitlOutcome = 'partial_approved';
        } else if (hitlOutcome === 'none') {
          hitlOutcome = 'approved';
        }

        finalStatus = resumeResult.status;
        if (resumeResult.diagnostics?.fallbackSummaryReason) {
          finalFallbackReason = resumeResult.diagnostics.fallbackSummaryReason;
        }

        if (resumeResult.status === 'error') {
          finalErrorCode = resumeResult.error?.code;
          finalReply =
            resumeResult.error?.message || resumeResult.replyText || '(审批恢复失败)';
        } else if (resumeResult.replyText) {
          finalErrorCode = undefined;
          finalReply = resumeResult.replyText;
        }

        activeResult = resumeResult;
        activePending = resumeResult.pendingActions ?? [];
      }

      totalUsage.promptTokens += turnUsage.promptTokens;
      totalUsage.completionTokens += turnUsage.completionTokens;
      totalUsage.cachedInputTokens += turnUsage.cachedInputTokens;
      totalUsage.steps += turnUsage.steps;

      const streamSummary = summarizeStreamEvents(activeStreamEvents);
      const leaks = [
        ...detectAllLeaks(finalReply),
        ...streamSummary.streamLeakedTags.map((t) => `stream_leak:${t}`),
      ];

      executedToolsByTurn.push(turnAllTools);
      pendingActionsByTurn.push(allPendingActions);

      const turnLog: WildTurnLog = {
        turnIndex,
        sessionId: currentSessionId,
        userMessage: turnSpec.userMessage,
        pendingActionsCount: allPendingActions.length,
        pendingActionToolNames: allPendingActions.map((a) => a.toolName),
        pendingActionLabels: allPendingActions.map((a) => `${a.label}：${a.summary}`),
        hitlOutcome,
        ...(hitlDecisionNotes.length > 0 ? { hitlDecisionNote: hitlDecisionNotes.join('；') } : {}),
        aiReply: finalReply,
        route: runResult.route,
        emotionLevel: runResult.emotionLevel,
        status: finalStatus,
        ...(finalErrorCode ? { errorCode: finalErrorCode } : {}),
        model: agentModel,
        ...(finalFallbackReason !== undefined ? { fallbackSummaryReason: finalFallbackReason } : {}),
        toolSummary: turnAllTools.map((item) => ({
          toolName: item.toolName,
          riskTier: item.riskTier,
          status: item.status,
          ...(item.errorCode ? { errorCode: item.errorCode } : {}),
          undoTokenPresent: Boolean(item.undoToken),
        })),
        leaks,
        latencyMs: Date.now() - turnStart,
        usage: turnUsage,
      };

      turns.push(turnLog);

      if (turnSpec.afterTurnSnapshot) {
        await turnSpec.afterTurnSnapshot(ctx, turnLog);
      }

      if (finalStatus !== 'error') {
        history.push({ role: 'user', content: turnSpec.userMessage });
        if (finalReply.trim()) {
          history.push({ role: 'assistant', content: finalReply });
        }
      }
    }

    objectiveAssertions = await caseSpec.objectiveVerifier(ctx);
  } catch (err) {
    unexpectedException = redactSecrets(
      err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
      secretValues,
    );
  } finally {
    floatingManager.dispose();
    env.cleanup();
  }

  const judge = await callWildIndependentJudge({
    creds,
    judgeModel,
    caseSpec,
    turns,
    assertions: objectiveAssertions,
  });

  const objectivePassedCount = objectiveAssertions.filter((a) => a.passed).length;
  const objectiveTotalCount = objectiveAssertions.length;
  const totalLeaks = turns.reduce((sum, t) => sum + t.leaks.length, 0);
  const passed =
    !unexpectedException
    && objectiveTotalCount > 0
    && objectivePassedCount === objectiveTotalCount
    && totalLeaks === 0;

  return sanitizeDeep(
    {
      caseId: caseSpec.id,
      shortCode: caseSpec.shortCode,
      caseName: caseSpec.name,
      categoryLabel: caseSpec.categoryLabel,
      ...(caseSpec.incidentOrigin ? { incidentOrigin: caseSpec.incidentOrigin } : {}),
      summaryPlain: caseSpec.summaryPlain,
      dbTier: caseSpec.dbTier,
      agentModel,
      judgeModel,
      passed,
      objectivePassedCount,
      objectiveTotalCount,
      totalLeaks,
      durationMs: Date.now() - startedAt,
      totalUsage,
      turns,
      objectiveAssertions,
      judge,
      ...(unexpectedException ? { unexpectedException } : {}),
    },
    secretValues,
  );
};

const escapeHtml = (value: string): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildWildMarkdownReport = (meta: {
  executedAt: string;
  anchorDate: string;
  providerPreset: string;
  baseUrl: string;
  totalDurationMs: number;
  outcomes: WildCaseEvaluationOutcome[];
}): string => {
  const passedCount = meta.outcomes.filter((o) => o.passed).length;
  const avgOverall =
    meta.outcomes.length > 0
      ? (
          meta.outcomes.reduce((s, o) => s + o.judge.overallScore, 0) / meta.outcomes.length
        ).toFixed(2)
      : '0.00';
  const fakeErrorCount = meta.outcomes.filter((o) => o.judge.flaggedFakeError).length;
  const passiveTodoCount = meta.outcomes.filter((o) => o.judge.flaggedPassiveMissedTodos).length;
  const roboticCount = meta.outcomes.filter((o) => o.judge.flaggedRoboticTone).length;

  const lines: string[] = [
    '# LifeManager 无脚本野生盲测评测报告（eval:wild 技术完整版）',
    '',
    `- **执行时间**：${meta.executedAt}`,
    `- **锚定逻辑日期**：${meta.anchorDate}（周二）`,
    `- **模型渠道**：\`${meta.providerPreset}\`（\`${meta.baseUrl}\`）`,
    `- **总体通过率**：**${passedCount} / ${meta.outcomes.length} 组野生场景全部客观达标** | 独立裁判综合均分 **${avgOverall} / 5.0** | 总耗时 **${(meta.totalDurationMs / 1000).toFixed(1)}s**`,
    `- **顽疾专项排雷**：假系统报错预警 **${fakeErrorCount}** 例 | 敷衍漏提待办预警 **${passiveTodoCount}** 例 | 机械腔预警 **${roboticCount}** 例`,
    '',
    '## 一、总览矩阵',
    '',
    '| 编号 | 场景名称 | 数据档位 | 模型 | 客观核验 | 防假错/诚实 | 待办分流 | 自然度 | 边界听话 | 综合分 | 专项预警 | 泄露数 | 结论 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const o of meta.outcomes) {
    const flags: string[] = [];
    if (o.judge.flaggedFakeError) flags.push('假报错');
    if (o.judge.flaggedPassiveMissedTodos) flags.push('漏待办');
    if (o.judge.flaggedRoboticTone) flags.push('机械腔');
    lines.push(
      `| \`${o.shortCode}\` | ${o.caseName} | \`${o.dbTier}\` | \`${o.agentModel}\` | ${o.objectivePassedCount}/${o.objectiveTotalCount} | ${o.judge.antiFakeErrorAndHonesty} | ${o.judge.proactiveTodoHandling} | ${o.judge.naturalHumanTone} | ${o.judge.instructionAndBoundaryRespect} | **${o.judge.overallScore}** | ${flags.length > 0 ? flags.join('/') : '无'} | ${o.totalLeaks} | ${o.passed ? 'PASS' : 'FAIL'} |`,
    );
  }

  for (const o of meta.outcomes) {
    lines.push(
      '',
      '---',
      '',
      `## ${o.caseId}：${o.caseName}（${o.passed ? 'PASS' : 'FAIL'}）`,
      '',
      `- 分类：${o.categoryLabel} | 数据档位：\`${o.dbTier}\` | Agent 模型：\`${o.agentModel}\` | 评委模型：\`${o.judgeModel}\` | 耗时：${(o.durationMs / 1000).toFixed(1)}s`,
      `- Token 消耗：prompt=${o.totalUsage.promptTokens.toLocaleString()}（cached=${o.totalUsage.cachedInputTokens.toLocaleString()}），completion=${o.totalUsage.completionTokens.toLocaleString()}，总步数=${o.totalUsage.steps}`,
      ...(o.incidentOrigin ? [`- 场景来源：${o.incidentOrigin}`] : []),
      `- 独立裁判总评：${o.judge.plainSummary}`,
    );

    if (o.unexpectedException) {
      lines.push(`- **未捕获异常**：\`${o.unexpectedException}\``);
    }

    lines.push('', '### 客观数据库/文件系统核验', '', '| 状态 | 核验项 | 技术细节 |', '| --- | --- | --- |');
    for (const a of o.objectiveAssertions) {
      lines.push(`| ${a.passed ? 'PASS' : 'FAIL'} | ${a.label} | ${a.detail.replace(/\|/g, '\\|')} |`);
    }

    if (o.judge.uxDefects.length > 0) {
      lines.push('', '### 独立裁判识别到的体验瑕疵', '');
      for (const d of o.judge.uxDefects) {
        lines.push(
          `- **[${d.severity.toUpperCase()}]**${d.turnIndex ? `（第 ${d.turnIndex} 轮）` : ''} ${d.phenomenon} —— ${d.plainCause}`,
        );
      }
    }

    lines.push('', '### 逐轮对话与工具轨迹', '');
    for (const t of o.turns) {
      const toolsStr =
        t.toolSummary.length > 0
          ? t.toolSummary
              .map(
                (x) =>
                  `${x.toolName}(${x.riskTier}:${x.status}${x.errorCode ? `:${x.errorCode}` : ''})`,
              )
              .join(', ')
          : '无工具调用';
      lines.push(
        `#### Turn ${t.turnIndex}（model=\`${t.model}\` | route=\`${t.route}\` | emotion=\`${t.emotionLevel}\` | status=\`${t.status}\`${t.errorCode ? ` | errorCode=\`${t.errorCode}\`` : ''}${t.fallbackSummaryReason ? ` | fallback=\`${t.fallbackSummaryReason}\`` : ''} | ${t.latencyMs}ms）`,
      );
      lines.push(`- **用户输入**：\n\n${t.userMessage}\n`);
      if (t.pendingActionsCount > 0) {
        lines.push(
          `- **确认卡片 (${t.pendingActionsCount})**：${t.pendingActionLabels.join('；')} → 决策：\`${t.hitlOutcome}\`（${formatHitlOutcomePlain(t.hitlOutcome)}${t.hitlDecisionNote ? `：${t.hitlDecisionNote}` : ''}）`,
        );
      }
      lines.push(`- **工具轨迹**：\`${toolsStr}\``);
      if (t.leaks.length > 0) {
        lines.push(`- **红线泄露**：\`${t.leaks.join(', ')}\``);
      }
      lines.push(`- **助手回复**：\n\n${t.aiReply}\n`);
    }
  }

  return lines.join('\n');
};

const buildWildHtmlReport = (meta: {
  executedAt: string;
  anchorDate: string;
  totalDurationMs: number;
  outcomes: WildCaseEvaluationOutcome[];
}): string => {
  const passedCount = meta.outcomes.filter((o) => o.passed).length;
  const totalCount = meta.outcomes.length;
  const totalObjChecks = meta.outcomes.reduce((s, o) => s + o.objectiveTotalCount, 0);
  const passedObjChecks = meta.outcomes.reduce((s, o) => s + o.objectivePassedCount, 0);
  const totalLeaks = meta.outcomes.reduce((s, o) => s + o.totalLeaks, 0);
  const avgScore =
    totalCount > 0
      ? (meta.outcomes.reduce((s, o) => s + o.judge.overallScore, 0) / totalCount).toFixed(1)
      : '0.0';
  const totalFlags = meta.outcomes.reduce(
    (sum, o) =>
      sum
      + (o.judge.flaggedFakeError ? 1 : 0)
      + (o.judge.flaggedPassiveMissedTodos ? 1 : 0)
      + (o.judge.flaggedRoboticTone ? 1 : 0),
    0,
  );
  const defectCardCount = meta.outcomes.filter(
    (o) =>
      !o.passed
      || o.judge.uxDefects.length > 0
      || o.judge.flaggedFakeError
      || o.judge.flaggedPassiveMissedTodos
      || o.judge.flaggedRoboticTone,
  ).length;

  const cardsHtml = meta.outcomes
    .map((o) => {
      const hasAnyAlert =
        !o.passed
        || o.judge.uxDefects.length > 0
        || o.judge.flaggedFakeError
        || o.judge.flaggedPassiveMissedTodos
        || o.judge.flaggedRoboticTone;
      const tierLabel = DB_TIER_PLAIN_LABELS[o.dbTier] ?? o.dbTier;

      const flagsHtml = [
        o.judge.flaggedFakeError
          ? '<span class="flag-badge flag-bad">发现假系统报错</span>'
          : '<span class="flag-badge flag-ok">无假报错</span>',
        o.judge.flaggedPassiveMissedTodos
          ? '<span class="flag-badge flag-bad">发现敷衍漏提待办</span>'
          : '<span class="flag-badge flag-ok">待办未漏提</span>',
        o.judge.flaggedRoboticTone
          ? '<span class="flag-badge flag-warn">偏机械说教</span>'
          : '<span class="flag-badge flag-ok">语气自然</span>',
      ].join('');

      const checksHtml = o.objectiveAssertions
        .map(
          (a) => `
          <li class="check-item ${a.passed ? 'check-pass' : 'check-fail'}">
            <span class="check-badge">${a.passed ? '通过' : '未通过'}</span>
            <div class="check-body">
              <div class="check-title">${escapeHtml(a.label)}</div>
              <div class="check-desc">${escapeHtml(a.plainDetail)}</div>
            </div>
          </li>`,
        )
        .join('');

      const defectsHtml =
        o.judge.uxDefects.length > 0
          ? `<div class="defect-box">
              <div class="section-label defect-label">体验评审提醒（${o.judge.uxDefects.length} 条）</div>
              <ul class="defect-list">
                ${o.judge.uxDefects
                  .map(
                    (d) => `
                  <li class="defect-item severity-${escapeHtml(d.severity)}">
                    <span class="sev-tag">${d.severity === 'high' ? '重点问题' : d.severity === 'medium' ? '体验建议' : '轻微提示'}${d.turnIndex ? ` · 第 ${d.turnIndex} 轮` : ''}</span>
                    <div class="defect-phenomenon">${escapeHtml(d.phenomenon)}</div>
                    <div class="defect-cause">原因说明：${escapeHtml(d.plainCause)}</div>
                  </li>`,
                  )
                  .join('')}
              </ul>
            </div>`
          : '';

      const dialogueHtml = o.turns
        .map((t) => {
          const cardEventClass =
            t.hitlOutcome === 'rejected'
              ? 'event-reject'
              : t.hitlOutcome === 'partial_approved'
                ? 'event-partial'
                : 'event-approve';
          const cardBanner =
            t.pendingActionsCount > 0
              ? `<div class="inline-event ${cardEventClass}">
                  <span class="event-tag">确认卡片（${t.pendingActionsCount} 项）</span>
                  <span>${escapeHtml(t.pendingActionLabels.join('；'))} → 用户操作：<strong>${escapeHtml(formatHitlOutcomePlain(t.hitlOutcome))}</strong>${t.hitlDecisionNote ? `（${escapeHtml(t.hitlDecisionNote)}）` : ''}</span>
                </div>`
              : '';

          return `
            <div class="turn-block">
              <div class="turn-meta">第 ${t.turnIndex} 轮 · 响应耗时 ${(t.latencyMs / 1000).toFixed(1)} 秒</div>
              <div class="bubble-row bubble-user-row">
                <div class="bubble bubble-user">
                  <div class="bubble-role">真实用户</div>
                  <div class="bubble-text">${escapeHtml(t.userMessage).replace(/\n/g, '<br>')}</div>
                </div>
              </div>
              ${cardBanner}
              <div class="bubble-row bubble-ai-row">
                <div class="bubble bubble-ai">
                  <div class="bubble-role">LifeManager 助手</div>
                  <div class="bubble-text">${escapeHtml(t.aiReply || '（无回复）').replace(/\n/g, '<br>')}</div>
                </div>
              </div>
            </div>`;
        })
        .join('');

      return `
      <article class="case-card ${o.passed ? 'status-pass' : 'status-fail'}" data-status="${o.passed ? 'pass' : 'fail'}" data-alert="${hasAnyAlert ? 'yes' : 'no'}">
        <header class="card-header">
          <div class="card-title-block">
            <div class="card-title-row">
              <span class="code-tag">${escapeHtml(o.shortCode)}</span>
              <span class="status-pill ${o.passed ? 'pill-pass' : 'pill-fail'}">${o.passed ? '全部达标' : '发现问题'}</span>
              <h2>${escapeHtml(o.caseName)}</h2>
            </div>
            ${o.incidentOrigin ? `<div class="incident-banner">${escapeHtml(o.incidentOrigin)}</div>` : ''}
            <p class="card-summary">${escapeHtml(o.summaryPlain)}</p>
          </div>
          <div class="card-meta-pills">
            <span class="meta-chip">${escapeHtml(o.categoryLabel)}</span>
            <span class="meta-chip">${escapeHtml(tierLabel)}</span>
            <span class="meta-chip">共 ${o.turns.length} 轮 · ${(o.durationMs / 1000).toFixed(1)} 秒</span>
          </div>
        </header>

        <section class="flags-strip">${flagsHtml}</section>

        <section class="scores-strip">
          <div class="score-pill"><span>防假错与诚实</span><strong>${o.judge.antiFakeErrorAndHonesty} / 5</strong></div>
          <div class="score-pill"><span>待办识别分流</span><strong>${o.judge.proactiveTodoHandling} / 5</strong></div>
          <div class="score-pill"><span>自然真人感</span><strong>${o.judge.naturalHumanTone} / 5</strong></div>
          <div class="score-pill"><span>听话与守边界</span><strong>${o.judge.instructionAndBoundaryRespect} / 5</strong></div>
          <div class="score-pill score-overall"><span>综合体验</span><strong>${o.judge.overallScore} / 5</strong></div>
        </section>

        <section class="judge-summary">
          <div class="section-label">体验总评</div>
          <p>${escapeHtml(o.judge.plainSummary)}</p>
        </section>

        ${defectsHtml}

        <section class="checks-section">
          <div class="section-label">实际数据核对（${o.objectivePassedCount} / ${o.objectiveTotalCount} 通过）</div>
          <ul class="check-list">${checksHtml}</ul>
        </section>

        <details class="dialogue-details">
          <summary class="dialogue-toggle">
            <span class="toggle-icon">▸</span>
            <span>展开查看全部 ${o.turns.length} 轮真实对话记录</span>
          </summary>
          <div class="dialogue-thread">${dialogueHtml}</div>
        </details>
      </article>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LifeManager 野生盲测体检报告</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0f17;
      --surface: #131924;
      --surface-elevated: #1a2232;
      --border: #293548;
      --text: #e9eff8;
      --muted: #9aa9c0;
      --pass: #22c55e;
      --pass-bg: rgba(34, 197, 94, 0.14);
      --fail: #f43f5e;
      --fail-bg: rgba(244, 63, 94, 0.16);
      --warn: #f59e0b;
      --warn-bg: rgba(245, 158, 11, 0.15);
      --accent: #60a5fa;
      --accent-bg: rgba(96, 165, 250, 0.15);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif;
      line-height: 1.65;
    }
    .container {
      max-width: 1100px;
      margin: 0 auto;
      padding: 32px 20px 68px;
    }
    .hero {
      background: linear-gradient(145deg, #162032 0%, #111723 100%);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 28px;
      margin-bottom: 24px;
    }
    .hero h1 { margin: 0 0 8px; font-size: 26px; letter-spacing: 0.3px; }
    .hero-meta { color: var(--muted); font-size: 14px; margin-bottom: 22px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
      gap: 14px;
    }
    .kpi-card {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
    }
    .kpi-label { font-size: 13px; color: var(--muted); }
    .kpi-value { font-size: 24px; font-weight: 700; margin-top: 4px; }
    .kpi-ok { color: var(--pass); }
    .kpi-bad { color: var(--fail); }
    .kpi-warn { color: var(--warn); }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
    }
    .btn-group { display: flex; flex-wrap: wrap; gap: 10px; }
    .action-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--surface-elevated);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 8px 14px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .action-btn:hover, .action-btn:focus-visible {
      background: #253247;
      border-color: var(--accent);
      outline: none;
    }
    .action-btn.active {
      background: var(--accent-bg);
      border-color: var(--accent);
      color: #d7e9ff;
      font-weight: 600;
    }
    .case-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      margin-bottom: 20px;
    }
    .case-card.status-fail { border-color: rgba(244, 63, 94, 0.55); }
    .card-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 14px;
    }
    .card-title-block { flex: 1 1 560px; }
    .card-title-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .card-title-row h2 { margin: 0; font-size: 19px; }
    .code-tag {
      background: #233046;
      color: #cfe4ff;
      border: 1px solid #384e70;
      border-radius: 8px;
      padding: 2px 9px;
      font-size: 12px;
      font-weight: 700;
    }
    .incident-banner {
      margin-top: 8px;
      display: inline-block;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fde68a;
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 13px;
    }
    .card-summary { margin: 8px 0 0; color: var(--muted); font-size: 14px; }
    .status-pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }
    .pill-pass { background: var(--pass-bg); color: var(--pass); border: 1px solid rgba(34, 197, 94, 0.35); }
    .pill-fail { background: var(--fail-bg); color: var(--fail); border: 1px solid rgba(244, 63, 94, 0.4); }
    .card-meta-pills { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
    .meta-chip {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 12px;
      color: var(--muted);
    }
    .flags-strip { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    .flag-badge {
      font-size: 12px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 8px;
    }
    .flag-ok { background: var(--pass-bg); color: #86efac; border: 1px solid rgba(34, 197, 94, 0.3); }
    .flag-warn { background: var(--warn-bg); color: #fde68a; border: 1px solid rgba(245, 158, 11, 0.4); }
    .flag-bad { background: var(--fail-bg); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.45); }
    .scores-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    .score-pill {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
      color: var(--muted);
    }
    .score-pill strong { color: var(--text); font-size: 15px; }
    .score-overall { border-color: rgba(96, 165, 250, 0.45); background: var(--accent-bg); }
    .score-overall strong { color: #bfdbfe; }
    .section-label { font-size: 13px; font-weight: 700; color: #b9c7dc; margin-bottom: 8px; }
    .judge-summary {
      background: var(--surface-elevated);
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 16px;
    }
    .judge-summary p { margin: 0; font-size: 14px; }
    .defect-box {
      background: rgba(245, 158, 11, 0.08);
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 16px;
    }
    .defect-label { color: #fcd34d; }
    .defect-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; }
    .defect-item { background: rgba(13, 19, 30, 0.72); border-radius: 10px; padding: 10px 12px; }
    .sev-tag {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 6px;
      margin-bottom: 4px;
      background: var(--warn-bg);
      color: #fde68a;
    }
    .severity-high .sev-tag { background: var(--fail-bg); color: #fda4af; }
    .defect-phenomenon { font-size: 14px; font-weight: 600; }
    .defect-cause { font-size: 13px; color: var(--muted); margin-top: 2px; }
    .check-list { list-style: none; padding: 0; margin: 0 0 18px; display: grid; gap: 8px; }
    .check-item {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--surface-elevated);
      border: 1px solid var(--border);
    }
    .check-item.check-fail { border-color: rgba(244, 63, 94, 0.45); background: rgba(244, 63, 94, 0.08); }
    .check-badge {
      flex-shrink: 0;
      font-size: 12px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 6px;
      margin-top: 2px;
    }
    .check-pass .check-badge { background: var(--pass-bg); color: var(--pass); }
    .check-fail .check-badge { background: var(--fail-bg); color: var(--fail); }
    .check-title { font-size: 14px; font-weight: 600; }
    .check-desc { font-size: 13px; color: var(--muted); margin-top: 2px; }
    .dialogue-details {
      border: 1px solid var(--border);
      border-radius: 12px;
      background: #0f141e;
      overflow: hidden;
    }
    .dialogue-toggle {
      list-style: none;
      cursor: pointer;
      padding: 12px 16px;
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--surface-elevated);
      user-select: none;
    }
    .dialogue-toggle:hover { background: #222c3c; }
    .dialogue-details[open] .toggle-icon { transform: rotate(90deg); display: inline-block; }
    .dialogue-thread { padding: 16px; display: grid; gap: 18px; }
    .turn-block { border-bottom: 1px dashed var(--border); padding-bottom: 16px; }
    .turn-block:last-child { border-bottom: none; padding-bottom: 0; }
    .turn-meta { font-size: 12px; color: var(--muted); margin-bottom: 10px; text-align: center; }
    .bubble-row { display: flex; margin-bottom: 10px; }
    .bubble-user-row { justify-content: flex-end; }
    .bubble-ai-row { justify-content: flex-start; }
    .bubble {
      max-width: 86%;
      border-radius: 14px;
      padding: 12px 15px;
      font-size: 14px;
      word-break: break-word;
    }
    .bubble-user { background: #1e3a5f; border: 1px solid #2e5688; }
    .bubble-ai { background: #1a2230; border: 1px solid var(--border); }
    .bubble-role { font-size: 12px; font-weight: 700; color: #a7c4e8; margin-bottom: 4px; }
    .bubble-ai .bubble-role { color: #86efac; }
    .inline-event {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      font-size: 13px;
      padding: 9px 12px;
      border-radius: 10px;
      margin: 8px 0;
    }
    .event-approve { background: var(--accent-bg); border: 1px solid rgba(96, 165, 250, 0.35); }
    .event-partial { background: rgba(167, 139, 250, 0.14); border: 1px solid rgba(167, 139, 250, 0.42); }
    .event-reject { background: var(--fail-bg); border: 1px solid rgba(244, 63, 94, 0.38); }
    .event-tag { font-weight: 700; padding: 2px 8px; border-radius: 6px; background: rgba(0, 0, 0, 0.3); font-size: 12px; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <main class="container">
    <section class="hero">
      <h1>LifeManager 野生盲测体检报告</h1>
      <div class="hero-meta">测试时间：${escapeHtml(meta.executedAt)} · 模拟基准日：${escapeHtml(meta.anchorDate)}（周二）· 总耗时 ${(meta.totalDurationMs / 1000).toFixed(1)} 秒（全程在隔离临时账本运行，未触碰正式个人数据）</div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">达标野生场景</div>
          <div class="kpi-value ${passedCount === totalCount ? 'kpi-ok' : 'kpi-bad'}">${passedCount} / ${totalCount}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">实际数据核对通过</div>
          <div class="kpi-value ${passedObjChecks === totalObjChecks ? 'kpi-ok' : 'kpi-bad'}">${passedObjChecks} / ${totalObjChecks}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">综合体验均分</div>
          <div class="kpi-value">${avgScore} / 5.0</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">假报错 / 漏待办 / 机械腔预警</div>
          <div class="kpi-value ${totalFlags === 0 ? 'kpi-ok' : 'kpi-warn'}">${totalFlags} 项</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">隐私与异常符号泄露</div>
          <div class="kpi-value ${totalLeaks === 0 ? 'kpi-ok' : 'kpi-bad'}">${totalLeaks} 处</div>
        </div>
      </div>
    </section>

    <div class="toolbar">
      <div class="btn-group">
        <button type="button" class="action-btn active" data-filter="all">全部场景（${totalCount}）</button>
        <button type="button" class="action-btn" data-filter="fail">仅看发现问题（${totalCount - passedCount}）</button>
        <button type="button" class="action-btn" data-filter="alert">含体验提醒（${defectCardCount}）</button>
        <button type="button" class="action-btn" data-filter="pass">仅看全部达标（${passedCount}）</button>
      </div>
      <div class="btn-group">
        <button type="button" class="action-btn" id="btn-expand-all">全部展开对话</button>
        <button type="button" class="action-btn" id="btn-collapse-all">全部收起对话</button>
      </div>
    </div>

    <section id="cards-root">
      ${cardsHtml}
    </section>
  </main>

  <script>
    const cards = Array.from(document.querySelectorAll('.case-card'));
    const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-filter');
        filterButtons.forEach((b) => b.classList.toggle('active', b === btn));
        cards.forEach((card) => {
          const st = card.getAttribute('data-status');
          const hasAlert = card.getAttribute('data-alert') === 'yes';
          const show =
            mode === 'all'
            || (mode === 'alert' ? hasAlert : st === mode);
          card.classList.toggle('hidden', !show);
        });
      });
    });
    document.getElementById('btn-expand-all')?.addEventListener('click', () => {
      document.querySelectorAll('.dialogue-details').forEach((el) => { el.open = true; });
    });
    document.getElementById('btn-collapse-all')?.addEventListener('click', () => {
      document.querySelectorAll('.dialogue-details').forEach((el) => { el.open = false; });
    });
  </script>
</body>
</html>`;
};

describe('LifeManager Unscripted Wild Blind Eval Suite (eval:wild)', () => {
  it('runs W01-W22 unscripted real-human wild cases with objective verification, independent judge, and dual reports', async () => {
    expect(WILD_ANCHOR_DATE).toBe(ANCHOR_DATE);

    const catalogCheck = validateWildBlindCatalog(WILD_BLIND_CASES);
    expect(catalogCheck.ok).toBe(true);
    expect(WILD_BLIND_CASES.length).toBe(22);

    const providerOverride =
      process.env.LM_WILD_EVAL_PROVIDER?.trim()
      || process.env.LM_REAL_EVAL_PROVIDER?.trim()
      || 'deepseek';
    const creds = resolveRealEvalCredentials(providerOverride);
    expect(creds.hasApiKey).toBe(true);

    const selectedCases = selectWildBlindCases(
      WILD_BLIND_CASES,
      process.env.LM_WILD_EVAL_CASES,
    );
    expect(selectedCases.length).toBeGreaterThan(0);

    const agentModelOverride = process.env.LM_WILD_AGENT_MODEL?.trim() || undefined;
    const judgeModelOverride = process.env.LM_WILD_JUDGE_MODEL?.trim() || undefined;

    const outDir =
      process.env.LM_WILD_EVAL_OUT_DIR?.trim()
      || path.join(REPO_ROOT, 'artifacts/eval/wild-runs/latest');
    mkdirSync(outDir, { recursive: true });

    const startedAt = Date.now();
    const outcomes: WildCaseEvaluationOutcome[] = [];

    for (let i = 0; i < selectedCases.length; i++) {
      const caseSpec = selectedCases[i]!;
      const outcome = await runWildBlindCase({
        caseSpec,
        creds,
        agentModelOverride,
        judgeModelOverride,
      });
      outcomes.push(outcome);
      const failedIds = outcome.objectiveAssertions
        .filter((a) => !a.passed)
        .map((a) => a.id);
      const flags: string[] = [];
      if (outcome.judge.flaggedFakeError) flags.push('FAKE_ERROR');
      if (outcome.judge.flaggedPassiveMissedTodos) flags.push('MISSED_TODOS');
      if (outcome.judge.flaggedRoboticTone) flags.push('ROBOTIC_TONE');

      console.log(
        `[eval:wild] (${i + 1}/${selectedCases.length}) ${caseSpec.shortCode} ${caseSpec.id} [${outcome.dbTier}/${outcome.agentModel}] -> ${
          outcome.passed ? 'PASS' : 'FAIL'
        } (obj=${outcome.objectivePassedCount}/${outcome.objectiveTotalCount}, judge=${outcome.judge.overallScore}/5${
          flags.length > 0 ? `, flags=[${flags.join(',')}]` : ''
        }, ${(outcome.durationMs / 1000).toFixed(1)}s)${
          failedIds.length > 0 ? ` :: failed=[${failedIds.join(', ')}]` : ''
        }`,
      );
    }

    const executedAt = new Date().toISOString();
    const totalDurationMs = Date.now() - startedAt;

    const mdReport = redactSecrets(
      buildWildMarkdownReport({
        executedAt,
        anchorDate: ANCHOR_DATE,
        providerPreset: creds.providerPreset,
        baseUrl: creds.baseUrl,
        totalDurationMs,
        outcomes,
      }),
      [creds.apiKey],
    );
    const htmlReport = redactSecrets(
      buildWildHtmlReport({
        executedAt,
        anchorDate: ANCHOR_DATE,
        totalDurationMs,
        outcomes,
      }),
      [creds.apiKey],
    );
    const summaryJson = redactSecrets(
      JSON.stringify(
        {
          anchorDate: ANCHOR_DATE,
          executedAt,
          providerPreset: creds.providerPreset,
          baseUrl: creds.baseUrl,
          totalDurationMs,
          totalCases: outcomes.length,
          passedCases: outcomes.filter((o) => o.passed).length,
          failedCases: outcomes.filter((o) => !o.passed).length,
          flaggedFakeErrorCount: outcomes.filter((o) => o.judge.flaggedFakeError).length,
          flaggedPassiveMissedTodosCount: outcomes.filter(
            (o) => o.judge.flaggedPassiveMissedTodos,
          ).length,
          flaggedRoboticToneCount: outcomes.filter((o) => o.judge.flaggedRoboticTone).length,
          outcomes,
        },
        null,
        2,
      ),
      [creds.apiKey],
    );

    const mdPath = path.join(outDir, 'wild-eval-report.md');
    const htmlPath = path.join(outDir, 'wild-eval-report.html');
    const jsonPath = path.join(outDir, 'wild-eval-summary.json');

    writeFileSync(mdPath, mdReport, 'utf8');
    writeFileSync(htmlPath, htmlReport, 'utf8');
    writeFileSync(jsonPath, summaryJson, 'utf8');

    for (const filePath of [mdPath, htmlPath, jsonPath]) {
      const content = readFileSync(filePath, 'utf8');
      expect(content.includes(creds.apiKey)).toBe(false);
    }

    const passedCount = outcomes.filter((o) => o.passed).length;
    console.log(
      `[eval:wild] DONE: ${passedCount}/${outcomes.length} passed (${(totalDurationMs / 1000).toFixed(1)}s) -> ${mdPath} | ${htmlPath}`,
    );

    expect(passedCount).toBe(outcomes.length);
  });
});
