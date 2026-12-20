import * as electron from 'electron';
import {
  buildAIAssistantCoachSystemPrompt,
  buildAIAssistantCoachUserPrompt,
} from '../../src/shared/ai/prompts';
import {
  AI_ASSISTANT_COACH_JSON_SCHEMA,
  AI_ASSISTANT_COACH_SCHEMA_NAME,
  createEmptyAIAssistantCoachResult,
  normalizeAIAssistantCoachResult,
} from '../../src/shared/ai/schemas';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { isProviderFallbackSurface } from '../../src/shared/ai/surfacePolicy';
import type {
  AIAssistantCoachError,
  AIAssistantCoachErrorCode,
  AIAssistantCoachInput,
  AIAssistantCoachResponse,
} from '../../src/types/ai';
import { truncateUtf16Safe } from '../../src/shared/textTruncate';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
  type ProviderParseSuccess,
} from './providerRegistry';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from './runCancellation';
import type { ProviderParseRequestWithStream } from './providers/structuredOutput';
import { sendAIStreamDelta } from './streamBridge';
import type { AIAssistantCoachResult } from '../../src/types/ai';

const { ipcMain } = electron;

const DEFAULT_COACH_TIMEOUT_MS = 20_000;
const OFFICIAL_CHAT_PRIMARY_COACH_TIMEOUT_MS = 45_000;
const MAX_COACH_HISTORY_MESSAGES = 6;
const MAX_COACH_HISTORY_ITEM_CHARS = 400;

interface NormalizedCoachHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

/** 安全规范化可选多轮历史（仅保留最近 6 条非空且未被上下文排除的 user/assistant 轮次）。 */
const normalizeCoachHistory = (value: unknown): NormalizedCoachHistoryEntry[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is { role: 'user' | 'assistant'; content: string } => (
      typeof item === 'object'
      && item !== null
      && ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'assistant')
      && typeof (item as { content?: unknown }).content === 'string'
      && (item as { content: string }).content.trim().length > 0
      && (item as { contextExcluded?: unknown }).contextExcluded !== true
    ))
    .slice(-MAX_COACH_HISTORY_MESSAGES)
    .map((item) => ({
      role: item.role,
      content: truncateUtf16Safe(item.content.trim(), MAX_COACH_HISTORY_ITEM_CHARS),
    }));
};

const formatCoachHistorySection = (
  history: readonly NormalizedCoachHistoryEntry[],
): string => {
  if (history.length === 0) {
    return '';
  }

  return [
    '近期对话脉络（仅供衔接多轮追问上下文，不要重复执行历史指令）：',
    ...history.map((entry) => `${entry.role === 'user' ? '用户' : '助手'}：${entry.content}`),
  ].join('\n');
};

// DeepSeek-V4-Flash 等模型偶发不守 JSON 结构（返回非 JSON 文本或折叠形状）。
// 结构纠偏重试只补发一次请求，覆盖解析失败与归一化后全空两类，不做多次重试。
const COACH_STRUCTURE_RETRY_NOTE = [
  '',
  '注意：上一次输出没有符合要求的 JSON 结构。请重新生成，严格只输出一个 JSON 对象：'
  + 'summary 为字符串，suggestions、clarifications 为字符串数组，'
  + 'taskCandidates、taskUpdates、memoryDrafts 为数组；不要输出 JSON 以外的任何内容。',
].join('\n');

const getCoachTimeoutMs = (
  providerPreset: AIAssistantCoachInput['providerPreset'],
): number => {
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.endpointTier === 'official' && preset.primarySurface === 'chat-completions') {
    return OFFICIAL_CHAT_PRIMARY_COACH_TIMEOUT_MS;
  }

  return DEFAULT_COACH_TIMEOUT_MS;
};

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const normalizeBoolean = (value: unknown): boolean => value === true;

/** runId 存在时构造 provider 流式回调（经 streamBridge 转发）；缺省 undefined 走旧整段路径。 */
const buildOnDeltaFromRunId = (runId: unknown): ProviderParseRequestWithStream['onDelta'] => {
  const normalizedRunId = typeof runId === 'string' ? runId.trim() : '';
  if (!normalizedRunId) {
    return undefined;
  }

  return {
    onTextDelta: (text: string) => {
      if (text) {
        sendAIStreamDelta(normalizedRunId, { kind: 'text-delta', payload: text });
      }
    },
    onReasoningDelta: (text: string) => {
      if (text) {
        sendAIStreamDelta(normalizedRunId, { kind: 'reasoning-delta', payload: text });
      }
    },
  };
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIAssistantCoachErrorCode => {
  if (statusCode === 200) {
    return message.toLowerCase().includes('invalid json')
      ? 'invalid-json'
      : 'invalid-schema';
  }
  if (statusCode === 400) {
    return 'bad-request';
  }
  if (statusCode === 401) {
    return 'unauthorized';
  }
  if (statusCode === 403) {
    return 'forbidden';
  }
  if (statusCode === 404) {
    return 'not-found';
  }
  if (statusCode === 429) {
    return 'rate-limit';
  }
  if (statusCode >= 500) {
    return 'server-error';
  }

  return 'unknown';
};

const buildFailureResult = (
  input: AIAssistantCoachInput,
  coachedAt: string,
  latencyMs: number,
  error: AIAssistantCoachError,
  overrides: Partial<AIAssistantCoachResponse> = {},
  /** provider 层已捕获的思考（结构解析失败时保留），缺省不透传。 */
  reasoning?: string,
): AIAssistantCoachResponse => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    coachedAt,
    latencyMs,
    message: overrides.message ?? (error.message.trim() || '学业陪跑生成失败'),
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    warnings: overrides.warnings ?? [],
    coached: overrides.coached ?? createEmptyAIAssistantCoachResult(),
    error,
  };
};

const buildPreflightError = (
  input: AIAssistantCoachInput,
  coachedAt: string,
  code: AIAssistantCoachErrorCode,
  message: string,
): AIAssistantCoachResponse =>
  buildFailureResult(input, coachedAt, 0, {
    code,
    retryable: false,
    message,
  });

const normalizeProviderRawResult = (rawResult: unknown): Record<string, unknown> => {
  if (isPlainObject(rawResult)) {
    return rawResult;
  }

  if (typeof rawResult === 'string') {
    try {
      const parsed = JSON.parse(rawResult);
      if (isPlainObject(parsed)) {
        return parsed;
      }
      throw new Error('invalid-schema');
    } catch {
      throw new Error('invalid-json');
    }
  }

  throw new Error('invalid-schema');
};

/** 读取 provider 层挂在错误对象上的已累积思考（见 structuredOutput 的 attachReasoningToError），无则空串。 */
const readErrorReasoning = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return '';
  }
  const reasoning = (error as { reasoning?: unknown }).reasoning;
  return typeof reasoning === 'string' ? reasoning.trim() : '';
};

const normalizeThrownError = (
  error: unknown,
  input: AIAssistantCoachInput,
  coachedAt: string,
  latencyMs: number,
  /** 结构解析失败时从错误对象读到的已累积思考，透传进失败结果（缺省不透传）。 */
  reasoning?: string,
  signal?: AbortSignal,
): AIAssistantCoachResponse => {
  if (isAIRunCancelledError(error, signal)) {
    return buildFailureResult(
      input,
      coachedAt,
      latencyMs,
      {
        code: 'cancelled',
        retryable: false,
        message: AI_RUN_CANCELLED_MESSAGE,
      },
      {
        message: AI_RUN_CANCELLED_MESSAGE,
      },
      reasoning,
    );
  }

  if (error instanceof ProviderValidationHttpError) {
    const code = mapStatusCodeToErrorCode(error.statusCode, error.message);
    return buildFailureResult(
      input,
      coachedAt,
      latencyMs,
      {
        code,
        statusCode: error.statusCode,
        retryable: code === 'rate-limit' || code === 'server-error',
        message: error.message,
      },
      {
        surface: error.surface,
      },
      reasoning,
    );
  }

  if (
    error instanceof Error
    && (error.message === 'timeout' || error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '学业陪跑生成超时',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的陪跑结果无法解析',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合项目结构的陪跑结果',
    }, {}, reasoning);
  }

  return buildFailureResult(input, coachedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '学业陪跑请求失败',
  }, {}, reasoning);
};

const isMeaningfulCoachPayload = (payload: AIAssistantCoachResult): boolean =>
  Boolean(payload.summary.trim())
  || payload.suggestions.length > 0
  || payload.clarifications.length > 0
  || payload.taskCandidates.length > 0
  || payload.taskUpdates.length > 0
  || payload.memoryDrafts.length > 0;

const isStructureParseError = (error: unknown): boolean =>
  error instanceof ProviderValidationHttpError && error.statusCode === 200;

export const coachWithAI = async (
  input: AIAssistantCoachInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量经 streamBridge 推送（尽力语义，不影响整段返回）。 */
    runId?: string | null;
  } = {},
): Promise<AIAssistantCoachResponse> => {
  const coachedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  // 流式是为增量上屏服务的：没有 runId 就没有订阅者，强制走整段路径省掉 SSE 分帧开销。
  const enableStreaming = normalizeBoolean(input.enableStreaming) && Boolean(deps.runId);
  const normalizedInput = normalizeOptionalString(input.input);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildFailureResult(input, coachedAt, 0, {
      code: 'unknown',
      retryable: false,
      message: 'Unsupported AI provider preset',
    });
  }

  if (!apiKey) {
    return buildPreflightError(input, coachedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, coachedAt, 'missing-base-url', '请先填写 Base URL');
  }

  if (!normalizedModel) {
    return buildPreflightError(input, coachedAt, 'missing-model', '请先填写模型名称');
  }

  if (!normalizedInput) {
    return buildPreflightError(input, coachedAt, 'missing-input', '请输入你想让 AI 陪跑的问题');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();
  const timeoutMs = getCoachTimeoutMs(input.providerPreset);

  return withRunCancellation(deps.runId, async (signal) => {
    try {
      const rawBaseUserPrompt = buildAIAssistantCoachUserPrompt(
        normalizedInput,
        input.context,
        input.contextPack,
      );
      const historySection = formatCoachHistorySection(normalizeCoachHistory(input.history));
      const baseUserPrompt = historySection
        ? (rawBaseUserPrompt.includes('\n用户请求：\n')
          ? rawBaseUserPrompt.replace('\n用户请求：\n', `\n${historySection}\n\n用户请求：\n`)
          : `${rawBaseUserPrompt}\n\n${historySection}`)
        : rawBaseUserPrompt;
      const onDelta = buildOnDeltaFromRunId(deps.runId);
      // 结构纠偏重试换新请求前先发 reset 清空渲染端已累积的正文/思考，再发状态文案
      // （与 parseInput 重试梯子同款，避免新旧尝试的增量重复串接）。
      const notifyRetryStatus = (message: string) => {
        if (deps.runId) {
          sendAIStreamDelta(deps.runId, { kind: 'reset', payload: '' });
          sendAIStreamDelta(deps.runId, { kind: 'status', payload: message });
        }
      };
      const requestCoach = (userPrompt: string) => {
        if (signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        const coachRequest: ProviderParseRequestWithStream = {
          providerPreset: input.providerPreset,
          baseUrl: normalizedBaseUrl,
          model: normalizedModel,
          apiKey,
          timeoutMs,
          enableStreaming,
          reasoningEffort: input.reasoningEffort,
          ...(signal ? { signal } : {}),
          systemPrompt: buildAIAssistantCoachSystemPrompt(),
          userPrompt,
          schemaName: AI_ASSISTANT_COACH_SCHEMA_NAME,
          schema: AI_ASSISTANT_COACH_JSON_SCHEMA as unknown as Record<string, unknown>,
          onDelta,
        };
        return registry.get(preset.kind).parseInput(coachRequest);
      };

      let providerResult: ProviderParseSuccess;
      try {
        providerResult = await requestCoach(baseUserPrompt);
      } catch (firstError) {
        if (isAIRunCancelledError(firstError, signal)) {
          throw new ProviderRunCancelledError();
        }
        if (!isStructureParseError(firstError)) {
          throw firstError;
        }
        notifyRetryStatus('结构纠偏重试中…');
        providerResult = await requestCoach(baseUserPrompt + COACH_STRUCTURE_RETRY_NOTE);
      }

      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }

      let normalizedPayload = normalizeAIAssistantCoachResult(
        normalizeProviderRawResult(providerResult.rawResult),
      );

      if (!isMeaningfulCoachPayload(normalizedPayload)) {
        if (signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        notifyRetryStatus('结构纠偏重试中…');
        const retryProviderResult = await requestCoach(
          baseUserPrompt + COACH_STRUCTURE_RETRY_NOTE,
        );
        if (signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        const retryPayload = normalizeAIAssistantCoachResult(
          normalizeProviderRawResult(retryProviderResult.rawResult),
        );
        if (isMeaningfulCoachPayload(retryPayload)) {
          providerResult = retryProviderResult;
          normalizedPayload = retryPayload;
        }
      }

      if (!isMeaningfulCoachPayload(normalizedPayload)) {
        if (deps.runId) {
          sendAIStreamDelta(deps.runId, { kind: 'error', payload: 'AI 返回的陪跑结果为空' });
        }
        return buildFailureResult(input, coachedAt, Date.now() - startedAt, {
          code: 'invalid-schema',
          retryable: false,
          message: 'AI 返回的陪跑结果为空',
        }, {
          surface: providerResult.surface,
          readiness: 'yellow',
          coached: normalizedPayload,
        }, providerResult.reasoning);
      }

      const usedFallbackSurface = isProviderFallbackSurface(
        input.providerPreset,
        providerResult.surface,
      );
      const warnings = usedFallbackSurface
        ? ['当前 provider 使用兼容回退链路，陪跑建议的结构化稳定性较弱。']
        : [];

      if (deps.runId) {
        sendAIStreamDelta(deps.runId, { kind: 'done', payload: '' });
      }
      return {
        ok: true,
        providerPreset: input.providerPreset,
        providerKind: preset.kind,
        normalizedBaseUrl,
        normalizedModel,
        surface: providerResult.surface,
        readiness: usedFallbackSurface ? 'yellow' : preset.readiness,
        coachedAt,
        latencyMs: Date.now() - startedAt,
        message: providerResult.message,
        ...(providerResult.reasoning?.trim() ? { reasoning: providerResult.reasoning.trim() } : {}),
        warnings,
        coached: normalizedPayload,
        error: null,
      };
    } catch (error) {
      const cancelled = isAIRunCancelledError(error, signal);
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, {
          kind: 'error',
          payload: cancelled
            ? AI_RUN_CANCELLED_MESSAGE
            : (error instanceof Error && error.message ? error.message : '学业陪跑生成失败'),
        });
      }
      return normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: normalizedBaseUrl,
          model: normalizedModel,
          input: normalizedInput,
        },
        coachedAt,
        Date.now() - startedAt,
        // 结构解析失败时保留 provider 已累积的思考（挂在错误对象上），供渲染端透出。
        readErrorReasoning(error) || undefined,
        signal,
      );
    }
  });
};

export const setupAICoach = (): void => {
  ipcMain.removeHandler('ai:coach');

  ipcMain.handle(
    'ai:coach',
    async (_event, input: AIAssistantCoachInput, runId?: string) => {
      const apiKey = getAiSecretStore().readApiKey();
      return coachWithAI(input, { apiKey, runId });
    },
  );
};
