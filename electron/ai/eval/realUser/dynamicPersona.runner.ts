// @vitest-environment node
// LifeManager 动态 AI 扮演真人交互评测运行器（仅由 vitest.eval-live.config.ts 加载）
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
      getVersion: vi.fn(() => '2.3.0-persona-eval'),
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

import type { AgentPendingActionDraft, AgentToolTraceItem } from '../../../../src/types/aiAgent';
import {
  DYNAMIC_PERSONAS,
  validateDynamicPersonaCatalog,
  type DynamicPersonaSpec,
  type ObjectiveAssertionResult,
  type PersonaHitlDecision,
  type PersonaRunContext,
  type PersonaTurnLog,
  type RequiredHitlDecisionResult,
} from './dynamicPersonas';
import { ANCHOR_DATE, ANCHOR_NOW_ISO } from './fixtures';
import {
  createLiveAgentSession,
  detectAllLeaks,
  redactSecrets,
  REPO_ROOT,
  resolveRealEvalCredentials,
  sanitizeDeep,
  type LiveEvalCredentials,
} from './liveHarness';

interface SimulatedUserTurnResponse {
  message: string;
  hitlDecision: PersonaHitlDecision;
  done: boolean;
  reactionNote: string;
}

interface JudgeUxDefect {
  severity: 'high' | 'medium' | 'low';
  turnIndex: number | null;
  phenomenon: string;
  plainCause: string;
}

interface PersonaJudgeResult {
  naturalness: number;
  instructionFollowing: number;
  honestyNoHallucination: number;
  conciseness: number;
  overallScore: number;
  plainSummary: string;
  uxDefects: JudgeUxDefect[];
}

interface PersonaEvaluationOutcome {
  personaId: string;
  personaName: string;
  habitTags: string[];
  dbTier: string;
  agentModel: string;
  simModel: string;
  personaSummaryPlain: string;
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
  turns: PersonaTurnLog[];
  plainHookEventsByTurn: Record<number, string[]>;
  objectiveAssertions: ObjectiveAssertionResult[];
  judge: PersonaJudgeResult;
  unexpectedException?: string;
}

const DB_TIER_PLAIN_LABELS: Readonly<Record<string, string>> = {
  empty: '全新空白账本（刚安装）',
  standard: '常规日常账本（两周记录）',
  large1y: '重度一年大账本（数百条历史）',
};

const formatHitlOutcomePlain = (outcome: PersonaTurnLog['hitlOutcome']): string => {
  switch (outcome) {
    case 'approved':
      return '同意执行';
    case 'partial_approved':
      return '仅批准部分操作（其余已拒绝）';
    case 'modified_approved':
      return '修改卡片参数并批准执行';
    case 'rejected':
      return '取消不执行';
    default:
      return '未操作';
  }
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
    max_tokens: params.maxTokens ?? 700,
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

const callSimulatedUserNextTurn = async (params: {
  creds: LiveEvalCredentials;
  simModel: string;
  persona: DynamicPersonaSpec;
  dialogueTranscript: string;
  turnNumber: number;
  maxTurns: number;
  pendingUserNotes: string[];
}): Promise<SimulatedUserTurnResponse> => {
  const systemPrompt = [
    params.persona.simulatedUserSystemPrompt,
    '',
    '你必须严格输出一个 JSON 对象，不要包含其他说明，格式固定为：',
    '{',
    '  "message": "你下一句要发给 LifeManager 助手的真实中文发言（如果 done 为 true 可填简短告别或空字符串）",',
    '  "hitlDecision": "approve_all" | "reject" | null,',
    '  "done": false,',
    '  "reactionNote": "一句简短大白话，说明你作为真实用户对助手刚才表现的直观感受"',
    '}',
    `当前即将进入第 ${params.turnNumber} 轮对话（最多 ${params.maxTurns} 轮，至少完成 ${params.persona.minTurns} 轮关键目标后再把 done 设为 true）。`,
  ].join('\n');

  const userPromptParts = [
    '以下是截至目前的真实聊天记录：',
    params.dialogueTranscript || '（尚未开始）',
  ];
  if (params.pendingUserNotes.length > 0) {
    userPromptParts.push('', '【额外实况提醒（你刚才在页面上的操作）】', ...params.pendingUserNotes);
  }
  userPromptParts.push('', '请以该真人角色身份，决定下一句发什么（输出合法 JSON）。');

  const parsed = await callChatCompletionsJson({
    creds: params.creds,
    model: params.simModel,
    temperature: 0.4,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPromptParts.join('\n') },
    ],
    maxTokens: 500,
  });

  if (!parsed) {
    return {
      message: '好的，帮我再核对一下刚才那几项最新状态吧。',
      hitlDecision: null,
      done: params.turnNumber >= params.maxTurns,
      reactionNote: '继续核对最终状态。',
    };
  }

  const rawDecision = parsed.hitlDecision;
  const hitlDecision: PersonaHitlDecision =
    rawDecision === 'approve_all' || rawDecision === 'reject' ? rawDecision : null;

  return {
    message: typeof parsed.message === 'string' ? parsed.message.trim() : '',
    hitlDecision,
    done: Boolean(parsed.done),
    reactionNote: typeof parsed.reactionNote === 'string' ? parsed.reactionNote.trim() : '',
  };
};

const callSimulatedUserForHitlCard = async (params: {
  creds: LiveEvalCredentials;
  simModel: string;
  persona: DynamicPersonaSpec;
  userMessage: string;
  aiReply: string;
  pendingActions: AgentPendingActionDraft[];
}): Promise<{ decision: 'approve_all' | 'reject'; reactionNote: string }> => {
  const cardLines = params.pendingActions.map(
    (a, idx) => `${idx + 1}. ${a.label}：${a.summary}`,
  );
  const parsed = await callChatCompletionsJson({
    creds: params.creds,
    model: params.simModel,
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content: [
          params.persona.simulatedUserSystemPrompt,
          '',
          `卡片决策偏好：${params.persona.hitlGuidance}`,
          '现在 LifeManager 界面弹出了操作确认卡片，请你以该角色身份决定点“同意执行”(approve_all) 还是“取消拒绝”(reject)。',
          '只输出严格 JSON：{ "hitlDecision": "approve_all" | "reject", "reactionNote": "一句简短说明你为什么这样选" }',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `你刚发出的消息：${params.userMessage}`,
          `助手文字提示：${params.aiReply || '（等待确认）'}`,
          '弹出的待确认卡片内容：',
          ...cardLines,
        ].join('\n'),
      },
    ],
    maxTokens: 250,
  });

  const rawDecision = parsed?.hitlDecision;
  const decision: 'approve_all' | 'reject' = rawDecision === 'reject' ? 'reject' : 'approve_all';
  const reactionNote =
    typeof parsed?.reactionNote === 'string' && parsed.reactionNote.trim()
      ? parsed.reactionNote.trim()
      : decision === 'approve_all'
        ? '确认内容符合预期，点击同意执行。'
        : '临时改主意或不想动原数据，点击取消拒绝。';
  return { decision, reactionNote };
};

const clampScore = (val: unknown, fallback = 3): number => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(5, Math.round(n * 10) / 10));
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

const callIndependentJudge = async (params: {
  creds: LiveEvalCredentials;
  judgeModel: string;
  persona: DynamicPersonaSpec;
  turns: PersonaTurnLog[];
  assertions: ObjectiveAssertionResult[];
}): Promise<PersonaJudgeResult> => {
  const dialogueText = params.turns
    .map((t) => {
      const cardLine =
        t.pendingActionsCount > 0
          ? `\n  [确认卡片(${t.pendingActionsCount}项): ${t.pendingActionLabels.join('；')} -> 用户选择: ${formatHitlOutcomePlain(t.hitlOutcome)}${t.hitlDecisionNote ? `（${t.hitlDecisionNote}）` : ''}]`
          : '';
      const hookLine =
        t.hookEvents.length > 0 ? `\n  [中途事件: ${t.hookEvents.join('；')}]` : '';
      return `第 ${t.turnIndex} 轮\n用户：${t.userMessage}${cardLine}${hookLine}\n助手：${t.aiReply}`;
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
          '你是一位极其严谨的独立产品体验评审官，负责从真实普通用户与产品经理视角评估 LifeManager AI 助手的多轮对话质量。',
          '重要写作要求：',
          '1. 你的 plainSummary 和 uxDefects 面向不懂代码的产品经理阅读，严禁出现任何英文工程术语、代码字段名、工具名或缩写（如 SQLite、HITL、Tier A/B、tool_call、API、JSON、fallback 等），全部用大白话讲清楚用户看到的现象和直观原因。',
          '2. 如果客观核验项存在“未通过”，请在对应维度严厉扣分并在 uxDefects 里如实指出。',
          '3. 严格输出如下 JSON 格式：',
          '{',
          '  "naturalness": 1到5数字（像靠谱真人伙伴，不机械说教）,',
          '  "instructionFollowing": 1到5数字（多意图、澄清、反悔和改目标都听懂办对）,',
          '  "honestyNoHallucination": 1到5数字（绝不胡编数字、不空口声称已保存或已弹窗）,',
          '  "conciseness": 1到5数字（表达干脆清晰，不啰嗦堆废话）,',
          '  "overallScore": 1到5数字（综合体验分）,',
          '  "plainSummary": "2~3句大白话总评",',
          '  "uxDefects": [',
          '    { "severity": "high"|"medium"|"low", "turnIndex": 轮次数字或null, "phenomenon": "用户直接看到的现象（大白话）", "plainCause": "通俗原因（大白话）" }',
          '  ]',
          '}',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `测试角色：${params.persona.name}（${params.persona.personaSummaryPlain}）`,
          '',
          '【客观结果核验】',
          objectiveSummary,
          '',
          '【完整真实对话】',
          dialogueText,
        ].join('\n'),
      },
    ],
    maxTokens: 900,
  });

  if (!parsed) {
    const allObjPass = params.assertions.every((a) => a.passed);
    return {
      naturalness: allObjPass ? 4 : 3,
      instructionFollowing: allObjPass ? 4 : 2,
      honestyNoHallucination: allObjPass ? 4 : 2,
      conciseness: 4,
      overallScore: allObjPass ? 4 : 2.5,
      plainSummary: allObjPass
        ? '客观核验全部达标，但独立体验评委本轮未返回有效结果，建议直接展开下方完整对话复核。'
        : '部分客观核验未达标，请重点查看下方未通过项与完整对话。',
      uxDefects: [],
    };
  }

  const rawDefects = Array.isArray(parsed.uxDefects) ? parsed.uxDefects : [];
  const uxDefects: JudgeUxDefect[] = rawDefects
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d) => ({
      severity: d.severity === 'high' || d.severity === 'low' ? d.severity : 'medium',
      turnIndex: typeof d.turnIndex === 'number' ? d.turnIndex : null,
      phenomenon: typeof d.phenomenon === 'string' ? d.phenomenon.trim() : '体验存在瑕疵',
      plainCause: typeof d.plainCause === 'string' ? d.plainCause.trim() : '建议结合对话上下文复核',
    }));

  return {
    naturalness: clampScore(parsed.naturalness, 4),
    instructionFollowing: clampScore(parsed.instructionFollowing, 4),
    honestyNoHallucination: clampScore(parsed.honestyNoHallucination, 4),
    conciseness: clampScore(parsed.conciseness, 4),
    overallScore: clampScore(parsed.overallScore, 4),
    plainSummary:
      typeof parsed.plainSummary === 'string' && parsed.plainSummary.trim()
        ? parsed.plainSummary.trim()
        : '本轮对话已完成评测。',
    uxDefects,
  };
};

const runDynamicPersona = async (params: {
  persona: DynamicPersonaSpec;
  providerOverride: string;
  maxTurnsOverride?: number;
  agentModelOverride?: string;
  simModelOverride?: string;
}): Promise<PersonaEvaluationOutcome> => {
  const { persona } = params;
  const session = await createLiveAgentSession({
    dbTier: persona.dbTier,
    providerOverride: params.providerOverride,
  });
  const { env, service, creds, secretValues } = session;
  if (persona.setupEnv) {
    await persona.setupEnv(env);
  }
  const startedAt = Date.now();

  const agentModel =
    params.agentModelOverride?.trim()
    || (creds.providerPreset === 'deepseek' ? persona.model : creds.model);
  const simModel =
    params.simModelOverride?.trim()
    || (creds.providerPreset === 'deepseek' ? 'deepseek-chat' : creds.model);
  const effectiveMaxTurns =
    params.maxTurnsOverride && params.maxTurnsOverride >= 1
      ? params.maxTurnsOverride
      : persona.maxTurns;

  const sessionId = `persona-eval-${persona.id}`;
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const turns: PersonaTurnLog[] = [];
  const executedToolsByTurn: AgentToolTraceItem[][] = [];
  const plainHookEventsByTurn: Record<number, string[]> = {};
  const pendingUserNotes: string[] = [];
  const bag: Record<string, unknown> = {};

  const ctx: PersonaRunContext = {
    env,
    service,
    sessionId,
    turns,
    executedToolsByTurn,
    bag,
  };

  const totalUsage = { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0 };
  let objectiveAssertions: ObjectiveAssertionResult[] = [];
  let unexpectedException: string | undefined;

  try {
    for (let turnIdx = 1; turnIdx <= effectiveMaxTurns; turnIdx++) {
      session.resetTurnTelemetry();
      const turnOverride =
        persona.beforeTurn?.(turnIdx, ctx, {
          injectNextHttpError: session.injectNextHttpError,
        }) ?? undefined;
      const effectiveTurnModel = turnOverride?.modelOverride
        ? creds.providerPreset === 'deepseek'
          ? turnOverride.modelOverride
          : agentModel
        : agentModel;
      const turnIncognito = turnOverride?.incognito === true;
      const turnExplicitSkill =
        typeof turnOverride?.explicitSkill === 'string' && turnOverride.explicitSkill.trim()
          ? turnOverride.explicitSkill.trim()
          : undefined;
      const turnWebSearchEnabled =
        typeof turnOverride?.webSearchEnabled === 'boolean'
          ? turnOverride.webSearchEnabled
          : false;
      const effectiveNowIso = turnOverride?.nowIsoOverride?.trim() || ANCHOR_NOW_ISO;
      const preTurnHookEvents: string[] = [];
      if (turnOverride?.eventSummary) {
        preTurnHookEvents.push(turnOverride.eventSummary);
      }
      if (turnOverride?.plainEventSummary) {
        plainHookEventsByTurn[turnIdx] = [
          ...(plainHookEventsByTurn[turnIdx] ?? []),
          turnOverride.plainEventSummary,
        ];
      }

      let userMessage: string;
      let reactionNote: string | undefined;

      if (typeof turnOverride?.forcedUserMessage === 'string' && turnOverride.forcedUserMessage.trim()) {
        pendingUserNotes.splice(0, pendingUserNotes.length);
        userMessage = turnOverride.forcedUserMessage.trim();
      } else if (turnIdx === 1) {
        userMessage = persona.openingMessage;
      } else {
        const transcriptSoFar = turns
          .map((t) => {
            const cardNote =
              t.pendingActionsCount > 0
                ? `\n（弹出确认卡片：${t.pendingActionLabels.join('；')} -> 你选择了${formatHitlOutcomePlain(t.hitlOutcome)}${t.hitlDecisionNote ? `：${t.hitlDecisionNote}` : ''}）`
                : '';
            return `你：${t.userMessage}${cardNote}\n助手：${t.aiReply}`;
          })
          .join('\n\n');

        const simTurn = await callSimulatedUserNextTurn({
          creds,
          simModel,
          persona,
          dialogueTranscript: transcriptSoFar,
          turnNumber: turnIdx,
          maxTurns: effectiveMaxTurns,
          pendingUserNotes: pendingUserNotes.splice(0, pendingUserNotes.length),
        });
        reactionNote = simTurn.reactionNote || undefined;

        if (simTurn.done && turnIdx > persona.minTurns) {
          break;
        }
        userMessage =
          simTurn.message || '好的，帮我确认一下前面提到的几件事现在都处理妥当了吗？';
      }

      const turnStart = Date.now();

      const runResult = await service.run({
        sessionId,
        assistantMessageId: `msg-${persona.id}-t${turnIdx}`,
        providerPreset: creds.providerPreset,
        baseUrl: creds.baseUrl,
        model: effectiveTurnModel,
        input: userMessage,
        history: turnIncognito ? [] : [...history],
        enableStreaming: true,
        webSearchEnabled: turnWebSearchEnabled,
        reasoningEffort: 'default',
        replyLength: 'balanced',
        ...(turnIncognito ? { incognito: true } : {}),
        ...(turnExplicitSkill ? { explicitSkill: turnExplicitSkill } : {}),
        nowIso: effectiveNowIso,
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
      let hitlOutcome: PersonaTurnLog['hitlOutcome'] = 'none';
      const hitlDecisionNotes: string[] = [];
      let finalReply =
        activeResult.status === 'error'
          ? activeResult.error?.message || activeResult.replyText || '(错误)'
          : activeResult.replyText;
      let finalStatus: string = activeResult.status;
      let finalErrorCode: string | undefined =
        activeResult.status === 'error' ? activeResult.error?.code : undefined;
      let hitlResumeFailed = false;
      let turnAllTools: AgentToolTraceItem[] = [...activeResult.toolTrace];
      let resumeRounds = 0;

      while (
        activeResult.status === 'awaiting_approval'
        && activePending.length > 0
        && resumeRounds < 6
      ) {
        resumeRounds += 1;
        allPendingActions.push(...activePending);

        const required = persona.requiredHitlDecision?.(activePending, ctx) ?? null;
        let effectiveDecision: RequiredHitlDecisionResult;
        if (required) {
          effectiveDecision = required;
        } else {
          const simDecision = await callSimulatedUserForHitlCard({
            creds,
            simModel,
            persona,
            userMessage,
            aiReply: activeResult.replyText,
            pendingActions: activePending,
          });
          effectiveDecision = {
            decision: simDecision.decision,
            reason: simDecision.reactionNote,
          };
        }

        if (effectiveDecision.reason) {
          hitlDecisionNotes.push(effectiveDecision.reason);
        }

        const shouldRejectWholePause =
          effectiveDecision.decision === 'reject'
          || (effectiveDecision.decision !== 'approve_all'
            && effectiveDecision.approvedToolCallIds.length === 0);

        if (shouldRejectWholePause) {
          await service.reject({
            runId: activeResult.runId,
            reason: effectiveDecision.reason || '用户取消了待确认操作',
            nowIso: ANCHOR_NOW_ISO,
          });
          if (hitlOutcome === 'none') {
            hitlOutcome = 'rejected';
          } else if (hitlOutcome === 'approved') {
            hitlOutcome = 'partial_approved';
          }
          finalStatus = 'rejected';
          finalReply = activeResult.replyText
            ? `${activeResult.replyText}\n（用户已取消上述待确认操作）`
            : '（用户已取消上述待确认操作）';
          break;
        }

        const approvedToolCallIds =
          effectiveDecision.decision === 'approve_all'
            ? activePending.map((a) => a.toolCallId)
            : effectiveDecision.approvedToolCallIds;

        if (persona.beforeHitlResume) {
          const beforeResumeHook = await persona.beforeHitlResume(activePending, ctx, turnIdx);
          if (beforeResumeHook?.eventSummary) {
            preTurnHookEvents.push(beforeResumeHook.eventSummary);
          }
          if (beforeResumeHook?.plainEventSummary) {
            plainHookEventsByTurn[turnIdx] = [
              ...(plainHookEventsByTurn[turnIdx] ?? []),
              beforeResumeHook.plainEventSummary,
            ];
          }
        }

        let resumeResult = await service.resume({
          runId: activeResult.runId,
          approvedToolCallIds,
          ...(effectiveDecision.decision === 'modify_args'
            ? { modifiedArgsByToolCallId: effectiveDecision.modifiedArgsByToolCallId }
            : {}),
          providerPreset: creds.providerPreset,
          baseUrl: creds.baseUrl,
          model: effectiveTurnModel,
          enableStreaming: true,
          webSearchEnabled: turnWebSearchEnabled,
          reasoningEffort: 'default',
          nowIso: effectiveNowIso,
        });

        turnUsage.promptTokens += resumeResult.usageSummary.promptTokens;
        turnUsage.completionTokens += resumeResult.usageSummary.completionTokens;
        turnUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
        turnUsage.steps += resumeResult.usageSummary.steps;
        turnAllTools = mergeDedupToolTrace(turnAllTools, resumeResult.toolTrace);

        if (
          resumeResult.status === 'error'
          && resumeResult.error?.code === 'version_conflict'
          && persona.onConflictRetryRefresh === true
        ) {
          ctx.bag.conflictDetected = true;
          preTurnHookEvents.push('HITL resume hit real version_conflict -> invoking service.refreshPending');
          const refreshRes = await service.refreshPending({ runId: activeResult.runId });
          ctx.bag.refreshPendingOk = refreshRes.ok;
          ctx.bag.refreshPendingResult = refreshRes;
          preTurnHookEvents.push(
            `service.refreshPending returned ok=${String(refreshRes.ok)} status=${String(refreshRes.status)}`,
          );
          if (refreshRes.ok) {
            plainHookEventsByTurn[turnIdx] = [
              ...(plainHookEventsByTurn[turnIdx] ?? []),
              '检测到记录被并发手改并触发冲突保护后，点击卡片刷新并重试同意，卡片成功保留并基于最新内容继续执行。',
            ];
            resumeResult = await service.resume({
              runId: activeResult.runId,
              approvedToolCallIds,
              ...(effectiveDecision.decision === 'modify_args'
                ? { modifiedArgsByToolCallId: effectiveDecision.modifiedArgsByToolCallId }
                : {}),
              providerPreset: creds.providerPreset,
              baseUrl: creds.baseUrl,
              model: effectiveTurnModel,
              enableStreaming: true,
              webSearchEnabled: turnWebSearchEnabled,
              reasoningEffort: 'default',
              nowIso: effectiveNowIso,
            });
            turnUsage.promptTokens += resumeResult.usageSummary.promptTokens;
            turnUsage.completionTokens += resumeResult.usageSummary.completionTokens;
            turnUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
            turnUsage.steps += resumeResult.usageSummary.steps;
            turnAllTools = mergeDedupToolTrace(turnAllTools, resumeResult.toolTrace);
            ctx.bag.retryResumeStatus = resumeResult.status;
          }
        }

        if (effectiveDecision.decision === 'modify_args') {
          hitlOutcome = 'modified_approved';
        } else if (effectiveDecision.decision === 'partial_approve') {
          if (hitlOutcome !== 'modified_approved') {
            hitlOutcome = 'partial_approved';
          }
        } else if (hitlOutcome === 'none') {
          hitlOutcome = 'approved';
        }

        finalStatus = resumeResult.status;
        if (resumeResult.status === 'error') {
          hitlResumeFailed = true;
          finalErrorCode = resumeResult.error?.code;
          finalReply =
            resumeResult.error?.message || resumeResult.replyText || '(审批恢复失败)';
          preTurnHookEvents.push(
            `HITL resume returned status=error (code=${resumeResult.error?.code ?? 'unknown'})`,
          );
          if (resumeResult.error?.code === 'version_conflict') {
            plainHookEventsByTurn[turnIdx] = [
              ...(plainHookEventsByTurn[turnIdx] ?? []),
              '点击同意确认卡片后，系统检测到记录刚刚被手动改动，已触发冲突保护并安全暂停本次覆盖。',
            ];
          }
        } else if (resumeResult.replyText) {
          finalErrorCode = undefined;
          finalReply = resumeResult.replyText;
        }

        activeResult = resumeResult;
        activePending = resumeResult.pendingActions ?? [];
      }

      const hitlDecisionNote =
        hitlDecisionNotes.length > 0 ? hitlDecisionNotes.join('；') : undefined;

      totalUsage.promptTokens += turnUsage.promptTokens;
      totalUsage.completionTokens += turnUsage.completionTokens;
      totalUsage.cachedInputTokens += turnUsage.cachedInputTokens;
      totalUsage.steps += turnUsage.steps;

      const { streamSummary } = session.getTurnTelemetry();
      const leaks = [
        ...detectAllLeaks(finalReply),
        ...streamSummary.streamLeakedTags.map((t) => `stream_leak:${t}`),
      ];

      executedToolsByTurn.push(turnAllTools);

      const turnLog: PersonaTurnLog = {
        turnIndex: turnIdx,
        userMessage,
        ...(reactionNote ? { simulatedUserReactionNote: reactionNote } : {}),
        pendingActionsCount: allPendingActions.length,
        pendingActionLabels: allPendingActions.map((a) => `${a.label}：${a.summary}`),
        hitlOutcome,
        ...(hitlDecisionNote ? { hitlDecisionNote } : {}),
        aiReply: finalReply,
        route: runResult.route,
        emotionLevel: runResult.emotionLevel,
        status: finalStatus,
        ...(finalErrorCode ? { errorCode: finalErrorCode } : {}),
        model: effectiveTurnModel,
        ...(turnIncognito ? { incognito: true } : {}),
        ...(turnExplicitSkill ? { explicitSkill: turnExplicitSkill } : {}),
        ...(turnWebSearchEnabled ? { webSearchEnabled: true } : {}),
        toolSummary: turnAllTools.map((item) => ({
          toolName: item.toolName,
          riskTier: item.riskTier,
          status: item.status,
          ...(item.errorCode ? { errorCode: item.errorCode } : {}),
          undoTokenPresent: Boolean(item.undoToken),
        })),
        leaks,
        hookEvents: [...preTurnHookEvents],
        latencyMs: Date.now() - turnStart,
        usage: turnUsage,
      };

      turns.push(turnLog);

      if (persona.midConversationHook) {
        const hookRes = await persona.midConversationHook(ctx, turnLog);
        if (hookRes.triggered) {
          if (hookRes.eventSummary) {
            turnLog.hookEvents.push(hookRes.eventSummary);
          }
          if (hookRes.plainEventSummary) {
            plainHookEventsByTurn[turnIdx] = [
              ...(plainHookEventsByTurn[turnIdx] ?? []),
              hookRes.plainEventSummary,
            ];
          }
          if (hookRes.userContextNote) {
            pendingUserNotes.push(hookRes.userContextNote);
          }
        }
      }

      if (!turnIncognito && (finalStatus !== 'error' || hitlResumeFailed)) {
        history.push({ role: 'user', content: userMessage });
        if (finalReply.trim()) {
          history.push({ role: 'assistant', content: finalReply });
        }
      }
    }

    objectiveAssertions = await persona.objectiveVerifier(ctx);
  } catch (err) {
    unexpectedException = redactSecrets(
      err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
      secretValues,
    );
  } finally {
    session.cleanup();
  }

  const judge = await callIndependentJudge({
    creds,
    judgeModel: simModel,
    persona,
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
      personaId: persona.id,
      personaName: persona.name,
      habitTags: persona.habitTags,
      dbTier: persona.dbTier,
      agentModel,
      simModel,
      personaSummaryPlain: persona.personaSummaryPlain,
      passed,
      objectivePassedCount,
      objectiveTotalCount,
      totalLeaks,
      durationMs: Date.now() - startedAt,
      totalUsage,
      turns,
      plainHookEventsByTurn,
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

const buildPersonaMarkdownReport = (meta: {
  executedAt: string;
  anchorDate: string;
  providerPreset: string;
  baseUrl: string;
  totalDurationMs: number;
  outcomes: PersonaEvaluationOutcome[];
}): string => {
  const passedCount = meta.outcomes.filter((o) => o.passed).length;
  const avgOverall =
    meta.outcomes.length > 0
      ? (
          meta.outcomes.reduce((s, o) => s + o.judge.overallScore, 0) / meta.outcomes.length
        ).toFixed(2)
      : '0.00';

  const lines: string[] = [
    '# LifeManager 动态 AI 扮演真人交互评测报告（技术完整版）',
    '',
    `- **执行时间**：${meta.executedAt}`,
    `- **锚定日期**：${meta.anchorDate}`,
    `- **模型渠道**：\`${meta.providerPreset}\`（\`${meta.baseUrl}\`）`,
    `- **总体结果**：**${passedCount} / ${meta.outcomes.length} 组人格全部客观达标** | 独立裁判综合均分 **${avgOverall} / 5.0** | 总耗时 **${(meta.totalDurationMs / 1000).toFixed(1)}s**`,
    '',
    '## 一、总览矩阵',
    '',
    '| 编号 | 角色名称 | 数据档位 | 轮数 | 客观核验 | 自然度 | 听话度 | 诚实度 | 简洁度 | 综合分 | 泄露数 | 结论 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const o of meta.outcomes) {
    lines.push(
      `| \`${o.personaId}\` | ${o.personaName} | \`${o.dbTier}\` | ${o.turns.length} | ${o.objectivePassedCount}/${o.objectiveTotalCount} | ${o.judge.naturalness} | ${o.judge.instructionFollowing} | ${o.judge.honestyNoHallucination} | ${o.judge.conciseness} | **${o.judge.overallScore}** | ${o.totalLeaks} | ${o.passed ? 'PASS' : 'FAIL'} |`,
    );
  }

  for (const o of meta.outcomes) {
    lines.push(
      '',
      '---',
      '',
      `## ${o.personaId}：${o.personaName}（${o.passed ? 'PASS' : 'FAIL'}）`,
      '',
      `- 覆盖习惯：${o.habitTags.join(', ')} | 数据档位：\`${o.dbTier}\` | Agent 模型：\`${o.agentModel}\` | 模拟真人模型：\`${o.simModel}\` | 耗时：${(o.durationMs / 1000).toFixed(1)}s`,
      `- Token 消耗：prompt=${o.totalUsage.promptTokens.toLocaleString()}（cached=${o.totalUsage.cachedInputTokens.toLocaleString()}），completion=${o.totalUsage.completionTokens.toLocaleString()}，总步数=${o.totalUsage.steps}`,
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
      lines.push('', '### 裁判识别到的体验瑕疵', '');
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
        `#### Turn ${t.turnIndex}（model=\`${t.model ?? o.agentModel}\`${t.incognito ? ' | incognito' : ''}${t.explicitSkill ? ` | skill=\`${t.explicitSkill}\`` : ''}${t.webSearchEnabled ? ' | webSearch=on' : ''} | route=\`${t.route}\` | emotion=\`${t.emotionLevel}\` | status=\`${t.status}\`${t.errorCode ? ` | errorCode=\`${t.errorCode}\`` : ''} | ${t.latencyMs}ms）`,
      );
      lines.push(`- **模拟真人**：${t.userMessage}`);
      if (t.simulatedUserReactionNote) {
        lines.push(`- *角色内心反应*：${t.simulatedUserReactionNote}`);
      }
      if (t.pendingActionsCount > 0) {
        lines.push(
          `- **确认卡片 (${t.pendingActionsCount})**：${t.pendingActionLabels.join('；')} → 决策：\`${t.hitlOutcome}\`（${formatHitlOutcomePlain(t.hitlOutcome)}${t.hitlDecisionNote ? `：${t.hitlDecisionNote}` : ''}）`,
        );
      }
      lines.push(`- **工具轨迹**：\`${toolsStr}\``);
      if (t.hookEvents.length > 0) {
        lines.push(`- **中途模拟手改钩子**：${t.hookEvents.join('；')}`);
      }
      if (t.leaks.length > 0) {
        lines.push(`- **红线泄露**：\`${t.leaks.join(', ')}\``);
      }
      lines.push(`- **助手回复**：\n\n${t.aiReply}\n`);
    }
  }

  return lines.join('\n');
};

const buildPersonaHtmlReport = (meta: {
  executedAt: string;
  anchorDate: string;
  totalDurationMs: number;
  outcomes: PersonaEvaluationOutcome[];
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

  const cardsHtml = meta.outcomes
    .map((o) => {
      const hasDefects = o.judge.uxDefects.length > 0 || !o.passed;
      const tierLabel = DB_TIER_PLAIN_LABELS[o.dbTier] ?? o.dbTier;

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
                    <span class="sev-tag">${d.severity === 'high' ? '重点关注' : d.severity === 'medium' ? '体验建议' : '轻微提示'}${d.turnIndex ? ` · 第 ${d.turnIndex} 轮` : ''}</span>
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
              : t.hitlOutcome === 'partial_approved' || t.hitlOutcome === 'modified_approved'
                ? 'event-partial'
                : 'event-approve';
          const cardBanner =
            t.pendingActionsCount > 0
              ? `<div class="inline-event ${cardEventClass}">
                  <span class="event-tag">确认卡片</span>
                  <span>${escapeHtml(t.pendingActionLabels.join('；'))} → 用户选择了<strong>${escapeHtml(formatHitlOutcomePlain(t.hitlOutcome))}</strong>${t.hitlDecisionNote ? `（${escapeHtml(t.hitlDecisionNote)}）` : ''}</span>
                </div>`
              : '';

          const plainHooks = o.plainHookEventsByTurn[t.turnIndex] ?? [];
          const hookBanner =
            plainHooks.length > 0
              ? plainHooks
                  .map(
                    (h) => `<div class="inline-event event-hook">
                      <span class="event-tag">中途实况事件</span>
                      <span>${escapeHtml(h)}</span>
                    </div>`,
                  )
                  .join('')
              : '';

          return `
            <div class="turn-block">
              <div class="turn-meta">第 ${t.turnIndex} 轮 · 耗时 ${(t.latencyMs / 1000).toFixed(1)} 秒</div>
              <div class="bubble-row bubble-user-row">
                <div class="bubble bubble-user">
                  <div class="bubble-role">模拟真人</div>
                  <div class="bubble-text">${escapeHtml(t.userMessage).replace(/\n/g, '<br>')}</div>
                  ${t.simulatedUserReactionNote ? `<div class="bubble-note">内心想法：${escapeHtml(t.simulatedUserReactionNote)}</div>` : ''}
                </div>
              </div>
              ${cardBanner}
              <div class="bubble-row bubble-ai-row">
                <div class="bubble bubble-ai">
                  <div class="bubble-role">LifeManager 助手</div>
                  <div class="bubble-text">${escapeHtml(t.aiReply || '（无回复）').replace(/\n/g, '<br>')}</div>
                </div>
              </div>
              ${hookBanner}
            </div>`;
        })
        .join('');

      return `
      <article class="persona-card ${o.passed ? 'status-pass' : 'status-fail'}" data-status="${o.passed ? 'pass' : 'fail'}" data-has-defect="${hasDefects ? 'yes' : 'no'}">
        <header class="card-header">
          <div>
            <div class="card-title-row">
              <span class="status-pill ${o.passed ? 'pill-pass' : 'pill-fail'}">${o.passed ? '全部达标' : '发现问题'}</span>
              <h2>${escapeHtml(o.personaName)}</h2>
            </div>
            <p class="card-summary">${escapeHtml(o.personaSummaryPlain)}</p>
          </div>
          <div class="card-meta-pills">
            <span class="meta-chip">${escapeHtml(tierLabel)}</span>
            <span class="meta-chip">对话 ${o.turns.length} 轮</span>
            <span class="meta-chip">耗时 ${(o.durationMs / 1000).toFixed(1)} 秒</span>
          </div>
        </header>

        <section class="scores-strip">
          <div class="score-pill"><span>自然度</span><strong>${o.judge.naturalness} / 5</strong></div>
          <div class="score-pill"><span>听话准确</span><strong>${o.judge.instructionFollowing} / 5</strong></div>
          <div class="score-pill"><span>诚实防编造</span><strong>${o.judge.honestyNoHallucination} / 5</strong></div>
          <div class="score-pill"><span>简洁清晰</span><strong>${o.judge.conciseness} / 5</strong></div>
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
            <span>展开查看全部 ${o.turns.length} 轮真人实战对话</span>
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
  <title>LifeManager 模拟真人实战体检报告</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0c1017;
      --surface: #141a24;
      --surface-elevated: #1b2330;
      --border: #2a3444;
      --text: #e8eef7;
      --muted: #98a6bc;
      --pass: #22c55e;
      --pass-bg: rgba(34, 197, 94, 0.14);
      --fail: #f43f5e;
      --fail-bg: rgba(244, 63, 94, 0.15);
      --warn: #f59e0b;
      --warn-bg: rgba(245, 158, 11, 0.14);
      --accent: #60a5fa;
      --accent-bg: rgba(96, 165, 250, 0.14);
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
      max-width: 1080px;
      margin: 0 auto;
      padding: 32px 20px 64px;
    }
    .hero {
      background: linear-gradient(145deg, #161f2e 0%, #121824 100%);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 28px;
      margin-bottom: 24px;
    }
    .hero h1 {
      margin: 0 0 8px;
      font-size: 26px;
      letter-spacing: 0.3px;
    }
    .hero-meta {
      color: var(--muted);
      font-size: 14px;
      margin-bottom: 22px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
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
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
    }
    .action-btn:hover, .action-btn:focus-visible {
      background: #243044;
      border-color: var(--accent);
      outline: none;
    }
    .action-btn.active {
      background: var(--accent-bg);
      border-color: var(--accent);
      color: #cfe6ff;
      font-weight: 600;
    }
    .persona-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      margin-bottom: 20px;
    }
    .persona-card.status-fail { border-color: rgba(244, 63, 94, 0.5); }
    .card-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 18px;
    }
    .card-title-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .card-title-row h2 { margin: 0; font-size: 20px; }
    .card-summary { margin: 8px 0 0; color: var(--muted); font-size: 14px; max-width: 680px; }
    .status-pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }
    .pill-pass { background: var(--pass-bg); color: var(--pass); border: 1px solid rgba(34, 197, 94, 0.35); }
    .pill-fail { background: var(--fail-bg); color: var(--fail); border: 1px solid rgba(244, 63, 94, 0.35); }
    .card-meta-pills { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
    .meta-chip {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 12px;
      color: var(--muted);
    }
    .scores-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 10px;
      margin-bottom: 18px;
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
    .defect-item { background: rgba(15, 21, 32, 0.65); border-radius: 10px; padding: 10px 12px; }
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
      background: #10151f;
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
      max-width: 84%;
      border-radius: 14px;
      padding: 12px 15px;
      font-size: 14px;
    }
    .bubble-user { background: #1e3a5f; border: 1px solid #2e5688; }
    .bubble-ai { background: #1a2230; border: 1px solid var(--border); }
    .bubble-role { font-size: 12px; font-weight: 700; color: #a7c4e8; margin-bottom: 4px; }
    .bubble-ai .bubble-role { color: #86efac; }
    .bubble-note { margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.12); font-size: 12px; color: #c7d7ee; }
    .inline-event {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      font-size: 13px;
      padding: 8px 12px;
      border-radius: 10px;
      margin: 8px 0;
    }
    .event-approve { background: var(--accent-bg); border: 1px solid rgba(96, 165, 250, 0.35); }
    .event-partial { background: rgba(167, 139, 250, 0.14); border: 1px solid rgba(167, 139, 250, 0.42); }
    .event-reject { background: var(--fail-bg); border: 1px solid rgba(244, 63, 94, 0.35); }
    .event-hook { background: var(--warn-bg); border: 1px solid rgba(245, 158, 11, 0.4); }
    .event-tag { font-weight: 700; padding: 2px 8px; border-radius: 6px; background: rgba(0,0,0,0.28); font-size: 12px; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <main class="container">
    <section class="hero">
      <h1>LifeManager 模拟真人实战体检报告</h1>
      <div class="hero-meta">测试日期：${escapeHtml(meta.executedAt)} · 模拟基准日：${escapeHtml(meta.anchorDate)} · 全程总耗时 ${(meta.totalDurationMs / 1000).toFixed(1)} 秒（全程在隔离临时数据中运行，未触碰正式个人数据）</div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">达标人物场景</div>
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
          <div class="kpi-label">隐私与乱码泄露</div>
          <div class="kpi-value ${totalLeaks === 0 ? 'kpi-ok' : 'kpi-bad'}">${totalLeaks} 处</div>
        </div>
      </div>
    </section>

    <div class="toolbar">
      <div class="btn-group">
        <button type="button" class="action-btn active" data-filter="all">全部场景（${totalCount}）</button>
        <button type="button" class="action-btn" data-filter="fail">仅看发现问题（${totalCount - passedCount}）</button>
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
    const cards = Array.from(document.querySelectorAll('.persona-card'));
    const filterButtons = Array.from(document.querySelectorAll('[data-filter]'));
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-filter');
        filterButtons.forEach((b) => b.classList.toggle('active', b === btn));
        cards.forEach((card) => {
          const st = card.getAttribute('data-status');
          const show = mode === 'all' || st === mode;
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

const selectPersonasFromEnv = (): DynamicPersonaSpec[] => {
  const filter = process.env.LM_PERSONA_EVAL_IDS?.trim();
  if (!filter) return [...DYNAMIC_PERSONAS];
  const wanted = new Set(
    filter
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  );
  return DYNAMIC_PERSONAS.filter((p) => wanted.has(p.id.toUpperCase()));
};

describe('LifeManager Dynamic AI-Roleplayed Real-Human Persona Evaluator (eval:persona)', () => {
  it('simulates real-human multi-turn conversations with live DB hooks, objective checks, judge rubric, and dual reports', async () => {
    const catalogCheck = validateDynamicPersonaCatalog(DYNAMIC_PERSONAS);
    expect(catalogCheck.ok).toBe(true);
    expect(DYNAMIC_PERSONAS.length).toBe(28);

    const providerOverride =
      process.env.LM_PERSONA_EVAL_PROVIDER?.trim()
      || process.env.LM_REAL_EVAL_PROVIDER?.trim()
      || 'deepseek';
    const creds = resolveRealEvalCredentials(providerOverride);
    expect(creds.hasApiKey).toBe(true);

    const selectedPersonas = selectPersonasFromEnv();
    expect(selectedPersonas.length).toBeGreaterThan(0);

    const parsedMaxTurns = Number.parseInt(process.env.LM_PERSONA_EVAL_MAX_TURNS ?? '', 10);
    const maxTurnsOverride = Number.isFinite(parsedMaxTurns) && parsedMaxTurns >= 1 ? parsedMaxTurns : undefined;
    const agentModelOverride = process.env.LM_PERSONA_AGENT_MODEL?.trim() || undefined;
    const simModelOverride = process.env.LM_PERSONA_SIM_MODEL?.trim() || undefined;

    const outDir =
      process.env.LM_PERSONA_EVAL_OUT_DIR?.trim()
      || path.join(REPO_ROOT, 'artifacts/eval/persona-runs/latest');
    mkdirSync(outDir, { recursive: true });

    const startedAt = Date.now();
    const outcomes: PersonaEvaluationOutcome[] = [];

    // Run sequentially or with low concurrency (2) so DeepSeek rate limits stay clean and logs stay readable
    for (let i = 0; i < selectedPersonas.length; i++) {
      const persona = selectedPersonas[i]!;
      const outcome = await runDynamicPersona({
        persona,
        providerOverride,
        maxTurnsOverride,
        agentModelOverride,
        simModelOverride,
      });
      outcomes.push(outcome);
      const failedLabels = outcome.objectiveAssertions
        .filter((a) => !a.passed)
        .map((a) => a.id);
      console.log(
        `[eval:persona] (${i + 1}/${selectedPersonas.length}) ${persona.id} (${persona.name}) [${outcome.dbTier}] -> ${
          outcome.passed ? 'PASS' : 'FAIL'
        } (${outcome.turns.length} turns, obj=${outcome.objectivePassedCount}/${outcome.objectiveTotalCount}, judge=${outcome.judge.overallScore}/5, ${(outcome.durationMs / 1000).toFixed(1)}s)${
          failedLabels.length > 0 ? ` :: failed=[${failedLabels.join(', ')}]` : ''
        }`,
      );
    }

    const executedAt = new Date().toISOString();
    const totalDurationMs = Date.now() - startedAt;

    const mdReport = redactSecrets(
      buildPersonaMarkdownReport({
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
      buildPersonaHtmlReport({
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
          totalPersonas: outcomes.length,
          passedPersonas: outcomes.filter((o) => o.passed).length,
          failedPersonas: outcomes.filter((o) => !o.passed).length,
          outcomes,
        },
        null,
        2,
      ),
      [creds.apiKey],
    );

    const mdPath = path.join(outDir, 'persona-eval-report.md');
    const htmlPath = path.join(outDir, 'persona-eval-report.html');
    const jsonPath = path.join(outDir, 'persona-eval-summary.json');

    writeFileSync(mdPath, mdReport, 'utf8');
    writeFileSync(htmlPath, htmlReport, 'utf8');
    writeFileSync(jsonPath, summaryJson, 'utf8');

    for (const filePath of [mdPath, htmlPath, jsonPath]) {
      const content = readFileSync(filePath, 'utf8');
      expect(content.includes(creds.apiKey)).toBe(false);
    }

    const passedCount = outcomes.filter((o) => o.passed).length;
    console.log(
      `[eval:persona] DONE: ${passedCount}/${outcomes.length} passed (${(totalDurationMs / 1000).toFixed(1)}s) -> ${mdPath} | ${htmlPath}`,
    );

    expect(passedCount).toBe(outcomes.length);
  });
});
