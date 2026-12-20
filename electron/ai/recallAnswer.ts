import * as electron from 'electron';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { isProviderFallbackSurface } from '../../src/shared/ai/surfacePolicy';
import {
  buildAIRecallAnswerSystemPrompt,
  buildAIRecallAnswerUserPrompt,
} from '../../src/shared/ai/recallAnswerPrompt';
import type {
  AIRecallAnswerError,
  AIRecallAnswerErrorCode,
  AIRecallAnswerInput,
  AIRecallAnswerResponse,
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

// 回看作答通道（2026-11-17 F3）：本地回看命中证据后由模型组织自然回答。
// 结构照 freeformChat.ts——纯文本 chat、无 JSON schema、流式经 streamBridge；
// 差异点：证据清单进用户提示词（渲染层确定性检索产出），历史裁剪 12 条。

const { ipcMain } = electron;

const DEFAULT_RECALL_ANSWER_TIMEOUT_MS = 20_000;
const OFFICIAL_CHAT_PRIMARY_RECALL_ANSWER_TIMEOUT_MS = 45_000;
const MAX_HISTORY_MESSAGES = 12;
const MAX_EVIDENCE_ITEMS = 8;
const MAX_EVIDENCE_BODY_CHARS = 200;

const getRecallAnswerTimeoutMs = (
  providerPreset: AIRecallAnswerInput['providerPreset'],
): number => {
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.endpointTier === 'official' && preset.primarySurface === 'chat-completions') {
    return OFFICIAL_CHAT_PRIMARY_RECALL_ANSWER_TIMEOUT_MS;
  }

  return DEFAULT_RECALL_ANSWER_TIMEOUT_MS;
};

const normalizeOptionalString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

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

const MAX_RECALL_HISTORY_ITEM_CHARS = 2000;

const normalizeHistory = (value: unknown): AIRecallAnswerInput['history'] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is AIRecallAnswerInput['history'][number] => (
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
      content: truncateUtf16Safe(item.content.trim(), MAX_RECALL_HISTORY_ITEM_CHARS),
    }));
};

const normalizeEvidence = (value: unknown): AIRecallAnswerInput['evidence'] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is AIRecallAnswerInput['evidence'][number] => (
      typeof item === 'object'
      && item !== null
      && typeof (item as { label?: unknown }).label === 'string'
      && (item as { label?: string }).label!.trim().length > 0
    ))
    .slice(0, MAX_EVIDENCE_ITEMS)
    .map((item) => {
      const typed = item as AIRecallAnswerInput['evidence'][number];
      return {
        sourceType: normalizeOptionalString(typed.sourceType) || 'unknown',
        label: typed.label.trim(),
        date: normalizeOptionalString(typed.date) || undefined,
        excerpt: truncateUtf16Safe(normalizeOptionalString(typed.excerpt), MAX_EVIDENCE_BODY_CHARS) || undefined,
        summary: truncateUtf16Safe(normalizeOptionalString(typed.summary), MAX_EVIDENCE_BODY_CHARS) || undefined,
      };
    });
};

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIRecallAnswerErrorCode => {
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
  input: AIRecallAnswerInput,
  repliedAt: string,
  latencyMs: number,
  error: AIRecallAnswerError,
  overrides: Partial<AIRecallAnswerResponse> = {},
  reasoning?: string,
): AIRecallAnswerResponse => {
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
      ?? (error.message.trim() || '回看作答生成失败'),
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    replyText: overrides.replyText ?? '',
    error,
  };
};

const buildPreflightError = (
  input: AIRecallAnswerInput,
  repliedAt: string,
  code: AIRecallAnswerErrorCode,
  message: string,
): AIRecallAnswerResponse =>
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
  input: AIRecallAnswerInput,
  repliedAt: string,
  latencyMs: number,
  reasoning?: string,
  signal?: AbortSignal,
): AIRecallAnswerResponse => {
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
      message: '回看作答生成超时',
    }, {}, reasoning);
  }

  return buildFailureResult(input, repliedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '回看作答请求失败',
  }, {}, reasoning);
};

export const recallAnswerWithAI = async (
  input: AIRecallAnswerInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量经 streamBridge 推送（尽力语义，不影响整段返回）。 */
    runId?: string | null;
  } = {},
): Promise<AIRecallAnswerResponse> => {
  const repliedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const normalizedInput = normalizeOptionalString(input.input);
  const normalizedEvidence = normalizeEvidence(input.evidence);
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

  if (!normalizedModel) {
    return buildPreflightError(input, repliedAt, 'missing-model', '请先填写模型名称');
  }

  if (!normalizedInput) {
    return buildPreflightError(input, repliedAt, 'missing-input', '请输入你想回看的问题');
  }

  // 空证据在渲染层已短路（不调模型）；主进程再兜一道，防绕过渲染层直调。
  if (normalizedEvidence.length === 0) {
    return buildPreflightError(input, repliedAt, 'missing-input', '回看没有命中证据，无需生成');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();
  const timeoutMs = getRecallAnswerTimeoutMs(input.providerPreset);
  const history = normalizeHistory(input.history);

  return withRunCancellation(deps.runId, async (signal) => {
    let providerResult: ProviderChatSuccess | null = null;
    try {
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      const chatRequest: ProviderChatRequestWithStream = {
        providerPreset: input.providerPreset,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs,
        // 流式是为增量上屏服务的：没有 runId 就没有订阅者，强制走整段路径省掉 SSE 分帧开销。
        enableStreaming: input.enableStreaming === true && Boolean(deps.runId),
        reasoningEffort: input.reasoningEffort,
        ...(signal ? { signal } : {}),
        systemPrompt: buildAIRecallAnswerSystemPrompt(),
        messages: [
          ...history,
          { role: 'user', content: buildAIRecallAnswerUserPrompt(
            normalizedInput,
            normalizedEvidence,
            normalizeOptionalString(input.rangeLabel) || undefined,
          ) },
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
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, {
          kind: 'error',
          payload: cancelled
            ? AI_RUN_CANCELLED_MESSAGE
            : (error instanceof Error && error.message ? error.message : '回看作答生成失败'),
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
        repliedAt,
        Date.now() - startedAt,
        providerResult?.reasoning?.trim() || readErrorReasoning(error) || undefined,
        signal,
      );
    }
  });
};

export const setupAIRecallAnswer = (): void => {
  ipcMain.removeHandler('ai:recall-answer');

  ipcMain.handle(
    'ai:recall-answer',
    async (_event, input: AIRecallAnswerInput, runId?: string) => {
      const apiKey = getAiSecretStore().readApiKey();
      return recallAnswerWithAI(input, { apiKey, runId });
    },
  );
};
