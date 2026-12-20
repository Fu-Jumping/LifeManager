import * as electron from 'electron';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { isProviderFallbackSurface } from '../../src/shared/ai/surfacePolicy';
import { buildAIFreeformChatSystemPrompt } from '../../src/shared/ai/freeformChatPrompt';
import type {
  AIFreeformChatError,
  AIFreeformChatErrorCode,
  AIFreeformChatHistoryEntry,
  AIFreeformChatInput,
  AIFreeformChatResponse,
} from '../../src/types/ai';
import { truncateUtf16Safe } from '../../src/shared/textTruncate';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
  type ProviderChatSuccess,
} from './providerRegistry';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from './runCancellation';
import type { ProviderChatRequestWithStream } from './providers/structuredOutput';
import { sendAIStreamDelta } from './streamBridge';
import { formatSafeErrorSnippet, validateAiProviderBaseUrl } from './networkSafety';

const { ipcMain } = electron;

const DEFAULT_FREEFORM_CHAT_TIMEOUT_MS = 20_000;
const OFFICIAL_CHAT_PRIMARY_FREEFORM_CHAT_TIMEOUT_MS = 45_000;
const MAX_HISTORY_MESSAGES = 12;

const getFreeformChatTimeoutMs = (
  providerPreset: AIFreeformChatInput['providerPreset'],
): number => {
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.endpointTier === 'official' && preset.primarySurface === 'chat-completions') {
    return OFFICIAL_CHAT_PRIMARY_FREEFORM_CHAT_TIMEOUT_MS;
  }

  return DEFAULT_FREEFORM_CHAT_TIMEOUT_MS;
};

const normalizeOptionalString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/** runId 存在时构造 provider 流式回调（经 streamBridge 转发）；缺省 undefined 走旧整段路径。 */
const buildOnDeltaFromRunId = (runId: unknown): ProviderChatRequestWithStream['onDelta'] => {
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

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const MAX_HISTORY_ITEM_CHARS = 2000;

const normalizeHistory = (
  value: unknown,
): AIFreeformChatHistoryEntry[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is AIFreeformChatHistoryEntry => (
      typeof item === 'object'
      && item !== null
      && (item.role === 'user' || item.role === 'assistant')
      && typeof item.content === 'string'
      && item.content.trim().length > 0
      && (item as { contextExcluded?: unknown }).contextExcluded !== true
    ))
    .slice(-MAX_HISTORY_MESSAGES)
    .map((item) => ({
      role: item.role,
      content: truncateUtf16Safe(item.content.trim(), MAX_HISTORY_ITEM_CHARS),
    }));
};

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIFreeformChatErrorCode => {
  if (statusCode === 200) {
    return message.toLowerCase().includes('invalid json')
      || message.toLowerCase().includes('empty response')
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
  input: AIFreeformChatInput,
  repliedAt: string,
  latencyMs: number,
  error: AIFreeformChatError,
  overrides: Partial<AIFreeformChatResponse> = {},
  /** provider 层已捕获的思考（响应解析失败时保留），缺省不透传。 */
  reasoning?: string,
): AIFreeformChatResponse => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    repliedAt,
    latencyMs,
    message: overrides.message
      ?? (error.message.trim() || '对话生成失败'),
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    replyText: overrides.replyText ?? '',
    error,
  };
};

const buildPreflightError = (
  input: AIFreeformChatInput,
  repliedAt: string,
  code: AIFreeformChatErrorCode,
  message: string,
): AIFreeformChatResponse =>
  buildFailureResult(input, repliedAt, 0, {
    code,
    retryable: false,
    message,
  });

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
  input: AIFreeformChatInput,
  repliedAt: string,
  latencyMs: number,
  /** 响应解析失败时保留的已捕获思考，透传进失败结果（缺省不透传）。 */
  reasoning?: string,
  signal?: AbortSignal,
): AIFreeformChatResponse => {
  if (isAIRunCancelledError(error, signal)) {
    return buildFailureResult(
      input,
      repliedAt,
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
      repliedAt,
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
    return buildFailureResult(input, repliedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '对话生成超时',
    }, {}, reasoning);
  }

  return buildFailureResult(input, repliedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '对话请求失败',
  }, {}, reasoning);
};

export const freeformChatWithAI = async (
  input: AIFreeformChatInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量经 streamBridge 推送（尽力语义，不影响整段返回）。 */
    runId?: string | null;
  } = {},
): Promise<AIFreeformChatResponse> => {
  const repliedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const normalizedInput = normalizeOptionalString(input.input);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildPreflightError(input, repliedAt, 'unknown', 'Unsupported AI provider preset');
  }

  if (!apiKey) {
    return buildPreflightError(input, repliedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, repliedAt, 'missing-base-url', '请先填写 Base URL');
  }

  let validatedBaseUrl = normalizedBaseUrl;
  try {
    validatedBaseUrl = validateAiProviderBaseUrl(normalizedBaseUrl);
  } catch (err) {
    return buildPreflightError(
      input,
      repliedAt,
      'missing-base-url',
      err instanceof Error ? err.message : 'Base URL 格式无效',
    );
  }

  if (!normalizedModel) {
    return buildPreflightError(input, repliedAt, 'missing-model', '请先填写模型名称');
  }

  if (!normalizedInput) {
    return buildPreflightError(input, repliedAt, 'missing-input', '请输入你想聊的内容');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();
  const timeoutMs = getFreeformChatTimeoutMs(input.providerPreset);
  const history = normalizeHistory(input.history);

  return withRunCancellation(deps.runId, async (signal) => {
    // providerResult 提升到 try 外：归一化失败等 catch 路径也能取到已捕获的思考。
    let providerResult: ProviderChatSuccess | null = null;
    try {
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      const chatRequest: ProviderChatRequestWithStream = {
        providerPreset: input.providerPreset,
        baseUrl: validatedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs,
        // 流式是为增量上屏服务的：没有 runId 就没有订阅者，强制走整段路径省掉 SSE 分帧开销。
        enableStreaming: input.enableStreaming === true && Boolean(deps.runId),
        reasoningEffort: input.reasoningEffort,
        ...(signal ? { signal } : {}),
        systemPrompt: buildAIFreeformChatSystemPrompt(input.context),
        messages: [
          ...history,
          { role: 'user', content: normalizedInput },
        ],
        onDelta: buildOnDeltaFromRunId(deps.runId),
      };
      providerResult = await registry.get(preset.kind).runChat(chatRequest);
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, { kind: 'done', payload: '' });
      }
      const usedFallbackSurface = isProviderFallbackSurface(
        input.providerPreset,
        providerResult.surface,
      );

      return {
        ok: true,
        providerPreset: input.providerPreset,
        providerKind: preset.kind,
        normalizedBaseUrl,
        normalizedModel,
        surface: providerResult.surface,
        readiness: usedFallbackSurface ? 'yellow' : preset.readiness,
        repliedAt,
        latencyMs: Date.now() - startedAt,
        message: providerResult.message,
        ...(providerResult.reasoning?.trim() ? { reasoning: providerResult.reasoning.trim() } : {}),
        replyText: providerResult.text,
        error: null,
      };
    } catch (error) {
      const cancelled = isAIRunCancelledError(error, signal);
      const safeMsg = cancelled
        ? AI_RUN_CANCELLED_MESSAGE
        : formatSafeErrorSnippet(
          error instanceof Error && error.message ? error.message : '对话生成失败',
          [apiKey],
        );
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, {
          kind: 'error',
          payload: safeMsg,
        });
      }
      const normalized = normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: validatedBaseUrl,
          model: normalizedModel,
          input: normalizedInput,
        },
        repliedAt,
        Date.now() - startedAt,
        // providerResult 在手（如归一化失败）优先用它的思考；否则读错误对象上挂的思考。
        providerResult?.reasoning?.trim() || readErrorReasoning(error) || undefined,
        signal,
      );
      if (!cancelled && normalized.error) {
        normalized.error.message = formatSafeErrorSnippet(normalized.error.message, [apiKey]);
        normalized.message = formatSafeErrorSnippet(normalized.message, [apiKey]);
      }
      return normalized;
    }
  });
};

export const setupAIFreeformChat = (): void => {
  ipcMain.removeHandler('ai:freeform-chat');

  ipcMain.handle(
    'ai:freeform-chat',
    async (_event, input: AIFreeformChatInput, runId?: string) => {
      const apiKey = getAiSecretStore().readApiKey();
      return freeformChatWithAI(input, { apiKey, runId });
    },
  );
};
