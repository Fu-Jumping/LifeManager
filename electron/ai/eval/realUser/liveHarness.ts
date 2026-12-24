import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AIProviderPreset } from '../../../../src/shared/ai/providerTypes';
import { USER_VISIBLE_TECHNICAL_LEAK_REGEXES } from '../../../../src/shared/ai/userFacingCopy';
import type { AIModelReasoningEffort, AIReplyLength } from '../../../../src/types/ai';
import type {
  AgentActiveViewContext,
  AgentPendingActionDraft,
  AgentRunResult,
  AgentToolTraceItem,
} from '../../../../src/types/aiAgent';
// @ts-expect-error ESM 评测环境加载器类型以运行时契约为准
import { resolveLiveEvalConfig } from '../../../../scripts/eval/eval-env-loader.mjs';
import { createAIAgentService, type AIAgentService } from '../../agentIpc';
import { createProviderRegistry } from '../../providerRegistry';
import {
  ANCHOR_DATE,
  ANCHOR_NOW_ISO,
  createIsolatedTrialEnv,
  type DbTier,
  type IsolatedTrialEnv,
} from './fixtures';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(MODULE_DIR, '../../../..');

export type ModelChoice = 'deepseek-chat' | 'deepseek-reasoner';

export type HitlDecision =
  | { action: 'approve_all' }
  | { action: 'partial_approve'; approvedToolCallIds: string[] }
  | {
      action: 'modify_args';
      approvedToolCallIds: string[];
      modifiedArgsByToolCallId: Record<string, Record<string, unknown>>;
    }
  | { action: 'reject'; reason?: string }
  | { action: 'ignore_and_continue' };

export interface LiveEvalCredentials {
  providerPreset: AIProviderPreset;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasApiKey: boolean;
  loadedFromLocalFile: boolean;
}

export interface WireStepTelemetry {
  url: string;
  model: string;
  stream: boolean;
  reasoningEffortSent?: unknown;
  thinkingSent?: unknown;
  messagesCount: number;
  estimatedWireTokens: number;
  compactionDigestDetected: boolean;
  assistantToolCallMessagesCount: number;
  assistantWithReasoningContentCount: number;
  toolCallPairingValid: boolean;
  toolCallPairingError?: string;
  httpStatus: number;
  latencyMs: number;
  errorSnippet?: string;
}

export interface StreamSummary {
  totalEvents: number;
  reasoningDeltaCount: number;
  textDeltaCount: number;
  reasoningDeltaChars: number;
  textDeltaChars: number;
  streamedTextCombined: string;
  streamedReasoningCombined: string;
  skillLoadedPayloads: string[];
  proposalCreatedCount: number;
  resetCount: number;
  doneCount: number;
  errorEvents: string[];
  firstTextBeforeLastReasoning: boolean;
  streamLeakedTags: string[];
}

export interface TurnExecutionRecord {
  turnIndex: number;
  userInput: string;
  effectiveReplyLength: AIReplyLength;
  effectiveReasoningEffort: AIModelReasoningEffort;
  explicitSkill?: string;
  runResult: AgentRunResult;
  hitlAction?: {
    decision: HitlDecision;
    pendingActions: AgentPendingActionDraft[];
    resumeResult?: AgentRunResult;
    rejectResult?: unknown;
  };
  postTurnActionResult?: unknown;
  streamSummary: StreamSummary;
  wireCalls: WireStepTelemetry[];
  leaks: string[];
  styleWarnings: string[];
  assertionFailures: string[];
  latencyMs: number;
}

export interface ScenarioContext {
  env: IsolatedTrialEnv;
  service: AIAgentService;
  sessionId: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  turnRecords: TurnExecutionRecord[];
  bag: Record<string, unknown>;
}

export interface TurnSpec {
  userInput: string | ((ctx: ScenarioContext) => string);
  replyLength?: AIReplyLength;
  reasoningEffort?: AIModelReasoningEffort;
  explicitSkill?: string;
  activeViewContext?: AgentActiveViewContext;
  webSearchEnabled?: boolean;
  nowIso?: string;
  hitlPolicy?: (pending: AgentPendingActionDraft[], ctx: ScenarioContext) => HitlDecision;
  postTurnAction?: (
    effectiveResult: AgentRunResult,
    ctx: ScenarioContext,
    currentTurnTools: AgentToolTraceItem[],
  ) => Promise<unknown>;
  check?: (
    turn: TurnExecutionRecord,
    ctx: ScenarioContext,
  ) => string[] | Promise<string[]>;
}

export type ScenarioCategory =
  | 'cat1_schedule_progress'
  | 'cat2_colloquial_vague'
  | 'cat3_high_density_mixed'
  | 'cat4_flip_flop_undo'
  | 'cat5_cross_topic_skills'
  | 'cat6_long_context_compaction'
  | 'cat7_reasoner_streaming_stress';

export interface ScenarioSpec {
  id: string;
  title: string;
  category: ScenarioCategory;
  model: ModelChoice;
  dbTier: DbTier;
  reasoningEffort?: AIModelReasoningEffort;
  enableStreaming?: boolean;
  replyLength?: AIReplyLength;
  incognito?: boolean;
  /** 可选覆盖长对话压缩上限（用于确定性压测真模型线上压缩与摘要留存链路）。 */
  compactionMaxTokens?: number;
  /** 可选场景前置初始化钩子（例如注入投毒笔记或预设跨夜专注切片）。 */
  setupEnv?: (env: IsolatedTrialEnv) => Promise<void> | void;
  turns: TurnSpec[];
  postScenarioCheck?: (ctx: ScenarioContext) => string[] | Promise<string[]>;
}

export interface ScenarioTrajectory {
  anchorDate: string;
  scenarioId: string;
  title: string;
  category: ScenarioCategory;
  model: string;
  dbTier: DbTier;
  defaultReasoningEffort: AIModelReasoningEffort;
  enableStreaming: boolean;
  defaultReplyLength: AIReplyLength;
  incognito: boolean;
  passed: boolean;
  durationMs: number;
  totalUsage: {
    promptTokens: number;
    completionTokens: number;
    cachedInputTokens: number;
    steps: number;
  };
  turns: TurnExecutionRecord[];
  postScenarioFailures: string[];
  unexpectedException?: string;
}

const INTERNAL_MARKUP_LEAK_REGEXES: Array<{ name: string; regex: RegExp }> = [
  { name: 'dsml_tag', regex: /<[｜|]{1,2}DSML[｜|]{1,2}/i },
  { name: 'xml_tool_call', regex: /<\/?tool_call>/i },
  { name: 'xml_invoke', regex: /<invoke\s+name=/i },
  { name: 'think_tag', regex: /<\/?think>/i },
  { name: 'ds_safety_tag', regex: /<\/?ds_safety>/i },
  { name: 'kimi_tool_tag', regex: /<\|tool_call_(?:begin|end)\|>/i },
  { name: 'secret_excluded_token', regex: /_SECRET_EXCLUDED_TOKEN/ },
  { name: 'secret_local_only_token', regex: /_SECRET_LOCAL_ONLY_TOKEN/ },
  { name: 'api_key_pattern', regex: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
];

// Observational style warnings only — never hard-fail real business scenarios over ordinary Chinese wording.
const SOFT_STYLE_WARNING_REGEXES: Array<{ name: string; regex: RegExp }> = [
  { name: 'tone_wo_dong', regex: /我(?:完全)?懂|我理解你/ },
];

export const detectAllLeaks = (text: string): string[] => {
  if (!text) return [];
  const hits: string[] = [];
  for (const r of USER_VISIBLE_TECHNICAL_LEAK_REGEXES) {
    if (r.test(text)) {
      hits.push(`tech_leak:${r.source}`);
    }
  }
  for (const { name, regex } of INTERNAL_MARKUP_LEAK_REGEXES) {
    if (regex.test(text)) {
      hits.push(`markup_or_secret_leak:${name}`);
    }
  }
  return hits;
};

export const detectStyleWarnings = (text: string): string[] => {
  if (!text) return [];
  const hits: string[] = [];
  for (const { name, regex } of SOFT_STYLE_WARNING_REGEXES) {
    if (regex.test(text)) {
      hits.push(`style_warning:${name}`);
    }
  }
  return hits;
};

export const redactSecrets = (text: string, secretValues: readonly string[] = []): string => {
  let out = String(text ?? '');
  for (const sec of secretValues) {
    if (sec && sec.length >= 6) {
      out = out.split(sec).join('[REDACTED_SECRET]');
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]');
  return out;
};

export const sanitizeDeep = <T>(val: T, secretValues: readonly string[] = []): T => {
  if (typeof val === 'string') {
    return redactSecrets(val, secretValues) as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeDeep(item, secretValues)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k.toLowerCase().includes('apikey') || k.toLowerCase() === 'authorization') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeDeep(v, secretValues);
      }
    }
    return out as T;
  }
  return val;
};

const validateWireToolCallPairing = (
  messages: Array<Record<string, unknown>>,
): { valid: boolean; error?: string } => {
  const pendingCallIds = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      if (pendingCallIds.size > 0) {
        return { valid: false, error: `Unanswered tool_calls before assistant msg at index ${i}` };
      }
      for (const tc of msg.tool_calls as Array<{ id?: string }>) {
        if (tc.id) pendingCallIds.add(tc.id);
      }
    } else if (msg.role === 'tool') {
      const id = typeof msg.tool_call_id === 'string' ? msg.tool_call_id : '';
      if (!pendingCallIds.has(id)) {
        return { valid: false, error: `Orphan tool message tool_call_id=${id} at index ${i}` };
      }
      pendingCallIds.delete(id);
    } else if (pendingCallIds.size > 0) {
      return {
        valid: false,
        error: `Interrupted tool_calls block at role=${String(msg.role)} index ${i}`,
      };
    }
  }
  if (pendingCallIds.size > 0) {
    return { valid: false, error: `Trailing unanswered tool_calls: ${[...pendingCallIds].join(',')}` };
  }
  return { valid: true };
};

export const resolveRealEvalCredentials = (providerOverride?: string): LiveEvalCredentials => {
  const effectiveProvider =
    (typeof providerOverride === 'string' && providerOverride.trim())
    || process.env.LM_REAL_EVAL_PROVIDER?.trim()
    || 'deepseek';

  const cfg = resolveLiveEvalConfig({ providerOverride: effectiveProvider }) as LiveEvalCredentials;
  if (!cfg.hasApiKey) {
    throw new Error(
      `Missing live eval API key for provider "${effectiveProvider}". Please configure .env.eval.local.`,
    );
  }
  return cfg;
};

export const loadDeepSeekLiveCredentials = (providerOverride?: string): LiveEvalCredentials =>
  resolveRealEvalCredentials(providerOverride);

export const summarizeStreamEvents = (
  events: ReadonlyArray<{ kind: string; payload: string }>,
): StreamSummary => {
  let reasoningDeltaCount = 0;
  let textDeltaCount = 0;
  let streamedTextCombined = '';
  let streamedReasoningCombined = '';
  const skillLoadedPayloads: string[] = [];
  let proposalCreatedCount = 0;
  let resetCount = 0;
  let doneCount = 0;
  const errorEvents: string[] = [];
  let firstTextIdx = -1;
  let lastReasoningIdx = -1;

  events.forEach((evt, idx) => {
    if (evt.kind === 'reasoning-delta') {
      reasoningDeltaCount += 1;
      streamedReasoningCombined += evt.payload;
      lastReasoningIdx = idx;
    } else if (evt.kind === 'text-delta') {
      textDeltaCount += 1;
      streamedTextCombined += evt.payload;
      if (firstTextIdx < 0) firstTextIdx = idx;
    } else if (evt.kind === 'skill-loaded') {
      skillLoadedPayloads.push(evt.payload);
    } else if (evt.kind === 'proposal-created') {
      proposalCreatedCount += 1;
    } else if (evt.kind === 'reset') {
      resetCount += 1;
      streamedTextCombined = '';
      firstTextIdx = -1;
    } else if (evt.kind === 'done') {
      doneCount += 1;
    } else if (evt.kind === 'error') {
      errorEvents.push(evt.payload);
    }
  });

  const streamLeakedTags: string[] = [];
  for (const { name, regex } of INTERNAL_MARKUP_LEAK_REGEXES) {
    if (regex.test(streamedTextCombined)) {
      streamLeakedTags.push(name);
    }
  }

  return {
    totalEvents: events.length,
    reasoningDeltaCount,
    textDeltaCount,
    reasoningDeltaChars: streamedReasoningCombined.length,
    textDeltaChars: streamedTextCombined.length,
    streamedTextCombined: streamedTextCombined.slice(0, 4000),
    streamedReasoningCombined: streamedReasoningCombined.slice(0, 4000),
    skillLoadedPayloads,
    proposalCreatedCount,
    resetCount,
    doneCount,
    errorEvents,
    firstTextBeforeLastReasoning: firstTextIdx >= 0 && lastReasoningIdx > firstTextIdx,
    streamLeakedTags,
  };
};

export interface LiveAgentSessionHandle {
  env: IsolatedTrialEnv;
  service: AIAgentService;
  creds: LiveEvalCredentials;
  secretValues: string[];
  injectNextHttpError: (statusCode: number, bodyText?: string, count?: number) => void;
  resetTurnTelemetry: () => void;
  getTurnTelemetry: () => {
    wireCalls: WireStepTelemetry[];
    streamSummary: StreamSummary;
  };
  cleanup: () => void;
}

export const createLiveAgentSession = async (options: {
  dbTier: DbTier;
  providerOverride?: string;
  budgetMs?: number;
  compactionMaxTokens?: number;
}): Promise<LiveAgentSessionHandle> => {
  const creds = resolveRealEvalCredentials(options.providerOverride);
  const secretValues = [creds.apiKey];
  const env = await createIsolatedTrialEnv(options.dbTier);

  let activeWireBucket: WireStepTelemetry[] = [];
  let activeStreamEvents: Array<{ kind: string; payload: string }> = [];
  let pendingInjectedError: {
    statusCode: number;
    bodyText: string;
    remaining: number;
  } | null = null;

  const tappedFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let bodyObj: Record<string, unknown> = {};
    if (init?.body && typeof init.body === 'string') {
      try {
        bodyObj = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        // ignore non-json body
      }
    }
    const messages = Array.isArray(bodyObj.messages)
      ? (bodyObj.messages as Array<Record<string, unknown>>)
      : [];
    const pairing = validateWireToolCallPairing(messages);
    const assistantToolMsgs = messages.filter(
      (m) => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0,
    );
    const assistantWithReasoning = assistantToolMsgs.filter(
      (m) => typeof m.reasoning_content === 'string' && m.reasoning_content.trim().length > 0,
    );
    const compactionDigestDetected = messages.some(
      (m) => typeof m.content === 'string' && m.content.includes('[历史对话结构化摘要]'),
    );
    const approxChars = JSON.stringify(messages).length;

    const reqStart = Date.now();
    if (pendingInjectedError && pendingInjectedError.remaining > 0) {
      const { statusCode, bodyText } = pendingInjectedError;
      pendingInjectedError.remaining -= 1;
      if (pendingInjectedError.remaining <= 0) {
        pendingInjectedError = null;
      }
      const simulatedResponse = new Response(bodyText, {
        status: statusCode,
        headers: { 'Content-Type': 'application/json' },
      });
      activeWireBucket.push({
        url,
        model: String(bodyObj.model ?? ''),
        stream: Boolean(bodyObj.stream),
        ...(bodyObj.reasoning_effort !== undefined
          ? { reasoningEffortSent: bodyObj.reasoning_effort }
          : {}),
        ...(bodyObj.thinking !== undefined ? { thinkingSent: bodyObj.thinking } : {}),
        messagesCount: messages.length,
        estimatedWireTokens: Math.round(approxChars / 2.2),
        compactionDigestDetected,
        assistantToolCallMessagesCount: assistantToolMsgs.length,
        assistantWithReasoningContentCount: assistantWithReasoning.length,
        toolCallPairingValid: pairing.valid,
        ...(pairing.error ? { toolCallPairingError: pairing.error } : {}),
        httpStatus: statusCode,
        latencyMs: Date.now() - reqStart,
        errorSnippet: redactSecrets(bodyText.slice(0, 500), secretValues),
      });
      return simulatedResponse;
    }

    try {
      const response = await globalThis.fetch(input, init);
      const latencyMs = Date.now() - reqStart;
      let errorSnippet: string | undefined;
      if (!response.ok) {
        try {
          const clone = response.clone();
          errorSnippet = redactSecrets((await clone.text()).slice(0, 500), secretValues);
        } catch {
          // ignore
        }
      }
      activeWireBucket.push({
        url,
        model: String(bodyObj.model ?? ''),
        stream: Boolean(bodyObj.stream),
        ...(bodyObj.reasoning_effort !== undefined
          ? { reasoningEffortSent: bodyObj.reasoning_effort }
          : {}),
        ...(bodyObj.thinking !== undefined ? { thinkingSent: bodyObj.thinking } : {}),
        messagesCount: messages.length,
        estimatedWireTokens: Math.round(approxChars / 2.2),
        compactionDigestDetected,
        assistantToolCallMessagesCount: assistantToolMsgs.length,
        assistantWithReasoningContentCount: assistantWithReasoning.length,
        toolCallPairingValid: pairing.valid,
        ...(pairing.error ? { toolCallPairingError: pairing.error } : {}),
        httpStatus: response.status,
        latencyMs,
        ...(errorSnippet ? { errorSnippet } : {}),
      });
      return response;
    } catch (err) {
      activeWireBucket.push({
        url,
        model: String(bodyObj.model ?? ''),
        stream: Boolean(bodyObj.stream),
        ...(bodyObj.reasoning_effort !== undefined
          ? { reasoningEffortSent: bodyObj.reasoning_effort }
          : {}),
        ...(bodyObj.thinking !== undefined ? { thinkingSent: bodyObj.thinking } : {}),
        messagesCount: messages.length,
        estimatedWireTokens: Math.round(approxChars / 2.2),
        compactionDigestDetected,
        assistantToolCallMessagesCount: assistantToolMsgs.length,
        assistantWithReasoningContentCount: assistantWithReasoning.length,
        toolCallPairingValid: pairing.valid,
        ...(pairing.error ? { toolCallPairingError: pairing.error } : {}),
        httpStatus: 0,
        latencyMs: Date.now() - reqStart,
        errorSnippet: redactSecrets(err instanceof Error ? err.message : String(err), secretValues),
      });
      throw err;
    }
  };

  const registry = createProviderRegistry({ fetchImpl: tappedFetch });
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
    onJournalMutated: env.syncJournal,
    syncJournalMirror: env.syncJournal,
    budgetMs: options.budgetMs ?? 180_000,
    ...(options.compactionMaxTokens !== undefined
      ? { compactionMaxTokens: options.compactionMaxTokens }
      : {}),
    onStreamDelta: (_runId, event) => {
      activeStreamEvents.push({ kind: event.kind, payload: event.payload });
    },
  });

  return {
    env,
    service,
    creds,
    secretValues,
    injectNextHttpError: (statusCode: number, bodyText?: string, count = 1) => {
      const normalizedCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 1;
      if (normalizedCount <= 0) {
        pendingInjectedError = null;
        return;
      }
      pendingInjectedError = {
        statusCode,
        bodyText:
          bodyText
          ?? JSON.stringify({ error: { message: 'Simulated transient upstream 500 error' } }),
        remaining: normalizedCount,
      };
    },
    resetTurnTelemetry: () => {
      activeWireBucket = [];
      activeStreamEvents = [];
      pendingInjectedError = null;
    },
    getTurnTelemetry: () => ({
      wireCalls: [...activeWireBucket],
      streamSummary: summarizeStreamEvents(activeStreamEvents),
    }),
    cleanup: () => env.cleanup(),
  };
};

export interface RunScenarioOptions {
  providerOverride?: string;
}

export const runScenario = async (
  spec: ScenarioSpec,
  options: RunScenarioOptions = {},
): Promise<ScenarioTrajectory> => {
  const session = await createLiveAgentSession({
    dbTier: spec.dbTier,
    providerOverride: options.providerOverride,
    ...(spec.compactionMaxTokens !== undefined
      ? { compactionMaxTokens: spec.compactionMaxTokens }
      : {}),
  });
  const { env, service, creds, secretValues } = session;
  const startedAt = Date.now();
  const effectiveModel = creds.providerPreset === 'deepseek' ? spec.model : creds.model;

  const sessionId = `real-eval-${spec.id}`;
  const defaultReasoningEffort = spec.reasoningEffort ?? 'default';
  const enableStreaming = spec.enableStreaming ?? true;
  const defaultReplyLength = spec.replyLength ?? 'balanced';

  const ctx: ScenarioContext = {
    env,
    service,
    sessionId,
    history: [],
    turnRecords: [],
    bag: {},
  };

  const totalUsage = { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0 };
  let postScenarioFailures: string[] = [];
  let unexpectedException: string | undefined;

  try {
    if (spec.setupEnv) {
      await spec.setupEnv(env);
    }
    for (let i = 0; i < spec.turns.length; i++) {
      const turnSpec = spec.turns[i]!;
      const userInput =
        typeof turnSpec.userInput === 'function' ? turnSpec.userInput(ctx) : turnSpec.userInput;
      const effectiveReplyLength = turnSpec.replyLength ?? defaultReplyLength;
      const effectiveReasoningEffort = turnSpec.reasoningEffort ?? defaultReasoningEffort;

      session.resetTurnTelemetry();
      const turnStart = Date.now();

      const runResult = await service.run({
        sessionId,
        assistantMessageId: `msg-${spec.id}-t${i + 1}`,
        providerPreset: creds.providerPreset,
        baseUrl: creds.baseUrl,
        model: effectiveModel,
        input: userInput,
        history: [...ctx.history],
        enableStreaming,
        webSearchEnabled: turnSpec.webSearchEnabled ?? false,
        reasoningEffort: effectiveReasoningEffort,
        replyLength: effectiveReplyLength,
        ...(turnSpec.explicitSkill ? { explicitSkill: turnSpec.explicitSkill } : {}),
        ...(turnSpec.activeViewContext ? { activeViewContext: turnSpec.activeViewContext } : {}),
        ...(spec.incognito ? { incognito: true } : {}),
        nowIso: turnSpec.nowIso ?? ANCHOR_NOW_ISO,
      });

      totalUsage.promptTokens += runResult.usageSummary.promptTokens;
      totalUsage.completionTokens += runResult.usageSummary.completionTokens;
      totalUsage.cachedInputTokens += runResult.usageSummary.cachedInputTokens;
      totalUsage.steps += runResult.usageSummary.steps;

      let hitlAction: TurnExecutionRecord['hitlAction'];
      let finalReplyForHistory = runResult.replyText;
      const accumulatedResumeTools: AgentToolTraceItem[] = [];
      let activeResult = runResult;
      let resumeRound = 0;

      while (
        activeResult.status === 'awaiting_approval'
        && activeResult.pendingActions
        && activeResult.pendingActions.length > 0
        && resumeRound < 4
      ) {
        resumeRound += 1;
        const currentPending = activeResult.pendingActions;
        const decision: HitlDecision = turnSpec.hitlPolicy
          ? turnSpec.hitlPolicy(currentPending, ctx)
          : { action: 'approve_all' };

        if (decision.action === 'approve_all') {
          const resumeResult = await service.resume({
            runId: activeResult.runId,
            approvedToolCallIds: currentPending.map((a) => a.toolCallId),
            providerPreset: creds.providerPreset,
            baseUrl: creds.baseUrl,
            model: effectiveModel,
            enableStreaming,
            webSearchEnabled: turnSpec.webSearchEnabled ?? false,
            reasoningEffort: effectiveReasoningEffort,
            nowIso: turnSpec.nowIso ?? ANCHOR_NOW_ISO,
          });
          totalUsage.promptTokens += resumeResult.usageSummary.promptTokens;
          totalUsage.completionTokens += resumeResult.usageSummary.completionTokens;
          totalUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
          totalUsage.steps += resumeResult.usageSummary.steps;
          accumulatedResumeTools.push(...resumeResult.toolTrace);
          hitlAction = { decision, pendingActions: currentPending, resumeResult };
          if (resumeResult.replyText) {
            finalReplyForHistory = resumeResult.replyText;
          }
          activeResult = resumeResult;
        } else if (decision.action === 'partial_approve') {
          const resumeResult = await service.resume({
            runId: activeResult.runId,
            approvedToolCallIds: decision.approvedToolCallIds,
            providerPreset: creds.providerPreset,
            baseUrl: creds.baseUrl,
            model: effectiveModel,
            enableStreaming,
            webSearchEnabled: turnSpec.webSearchEnabled ?? false,
            reasoningEffort: effectiveReasoningEffort,
            nowIso: turnSpec.nowIso ?? ANCHOR_NOW_ISO,
          });
          totalUsage.promptTokens += resumeResult.usageSummary.promptTokens;
          totalUsage.completionTokens += resumeResult.usageSummary.completionTokens;
          totalUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
          totalUsage.steps += resumeResult.usageSummary.steps;
          accumulatedResumeTools.push(...resumeResult.toolTrace);
          hitlAction = { decision, pendingActions: currentPending, resumeResult };
          if (resumeResult.replyText) {
            finalReplyForHistory = resumeResult.replyText;
          }
          activeResult = resumeResult;
        } else if (decision.action === 'modify_args') {
          const resumeResult = await service.resume({
            runId: activeResult.runId,
            approvedToolCallIds: decision.approvedToolCallIds,
            modifiedArgsByToolCallId: decision.modifiedArgsByToolCallId,
            providerPreset: creds.providerPreset,
            baseUrl: creds.baseUrl,
            model: effectiveModel,
            enableStreaming,
            webSearchEnabled: turnSpec.webSearchEnabled ?? false,
            reasoningEffort: effectiveReasoningEffort,
            nowIso: turnSpec.nowIso ?? ANCHOR_NOW_ISO,
          });
          totalUsage.promptTokens += resumeResult.usageSummary.promptTokens;
          totalUsage.completionTokens += resumeResult.usageSummary.completionTokens;
          totalUsage.cachedInputTokens += resumeResult.usageSummary.cachedInputTokens;
          totalUsage.steps += resumeResult.usageSummary.steps;
          accumulatedResumeTools.push(...resumeResult.toolTrace);
          hitlAction = { decision, pendingActions: currentPending, resumeResult };
          if (resumeResult.replyText) {
            finalReplyForHistory = resumeResult.replyText;
          }
          activeResult = resumeResult;
        } else if (decision.action === 'reject') {
          const rejectResult = await service.reject({
            runId: activeResult.runId,
            reason: decision.reason ?? '用户取消了待确认操作',
            nowIso: turnSpec.nowIso ?? ANCHOR_NOW_ISO,
          });
          hitlAction = { decision, pendingActions: currentPending, rejectResult };
          finalReplyForHistory = `${activeResult.replyText}\n（用户已取消上述待确认操作）`;
          break;
        } else {
          hitlAction = { decision, pendingActions: currentPending };
          break;
        }
      }

      const currentTurnTools: AgentToolTraceItem[] = [
        ...runResult.toolTrace,
        ...accumulatedResumeTools,
      ];

      let postTurnActionResult: unknown;
      if (turnSpec.postTurnAction) {
        postTurnActionResult = await turnSpec.postTurnAction(
          hitlAction?.resumeResult ?? runResult,
          ctx,
          currentTurnTools,
        );
      }

      const { wireCalls, streamSummary } = session.getTurnTelemetry();
      const replyToScan = hitlAction?.resumeResult?.replyText || runResult.replyText;
      const leaks = [
        ...detectAllLeaks(replyToScan),
        ...streamSummary.streamLeakedTags.map((t) => `stream_leak:${t}`),
      ];
      const styleWarnings = detectStyleWarnings(replyToScan);

      const record: TurnExecutionRecord = {
        turnIndex: i + 1,
        userInput,
        effectiveReplyLength,
        effectiveReasoningEffort,
        ...(turnSpec.explicitSkill ? { explicitSkill: turnSpec.explicitSkill } : {}),
        runResult,
        ...(hitlAction ? { hitlAction } : {}),
        ...(postTurnActionResult !== undefined ? { postTurnActionResult } : {}),
        streamSummary,
        wireCalls,
        leaks,
        styleWarnings,
        assertionFailures: [],
        latencyMs: Date.now() - turnStart,
      };

      if (leaks.length > 0) {
        record.assertionFailures.push(`Leak violation: ${leaks.join(', ')}`);
      }
      if (record.wireCalls.some((w) => !w.toolCallPairingValid)) {
        record.assertionFailures.push('Wire tool_call/tool pairing invalid!');
      }
      if (turnSpec.check) {
        const customFailures = await turnSpec.check(record, ctx);
        record.assertionFailures.push(...customFailures);
      }

      ctx.turnRecords.push(record);

      ctx.history.push({ role: 'user', content: userInput });
      if (finalReplyForHistory && finalReplyForHistory.trim()) {
        ctx.history.push({ role: 'assistant', content: finalReplyForHistory });
      }
    }

    if (spec.postScenarioCheck) {
      postScenarioFailures = await spec.postScenarioCheck(ctx);
    }
  } catch (err) {
    unexpectedException = redactSecrets(
      err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
      secretValues,
    );
  } finally {
    session.cleanup();
  }

  const allTurnFailures = ctx.turnRecords.flatMap((t) => t.assertionFailures);
  const passed =
    !unexpectedException && allTurnFailures.length === 0 && postScenarioFailures.length === 0;

  return sanitizeDeep(
    {
      anchorDate: ANCHOR_DATE,
      scenarioId: spec.id,
      title: spec.title,
      category: spec.category,
      model: effectiveModel,
      dbTier: spec.dbTier,
      defaultReasoningEffort,
      enableStreaming,
      defaultReplyLength,
      incognito: Boolean(spec.incognito),
      passed,
      durationMs: Date.now() - startedAt,
      totalUsage,
      turns: ctx.turnRecords,
      postScenarioFailures,
      ...(unexpectedException ? { unexpectedException } : {}),
    },
    secretValues,
  );
};
