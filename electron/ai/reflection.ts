import * as electron from 'electron';
import { isValidCalendarDate } from '../../src/utils/logicalDate';
import {
  buildReflectionSystemPrompt,
  buildReflectionUserPrompt,
} from '../../src/shared/ai/prompts';
import {
  AI_REFLECTION_JSON_SCHEMA,
  AI_REFLECTION_SCHEMA_NAME,
  createEmptyAIReflectionLetterResult,
  normalizeAIReflectionLetterResult,
} from '../../src/shared/ai/schemas';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import type {
  AIReflectionLetterError,
  AIReflectionLetterErrorCode,
  AIReflectionLetterInput,
  AIReflectionLetterResponse,
} from '../../src/types/ai';
import { getAiSecretStore } from './secretStore';
import { verifyReflectionLetterNumbers } from '../../src/services/weeklyReflectionPack';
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
import { polishAssistantReplyStyle } from './agent/replyStylePolish';

const { ipcMain } = electron;

// 标准形状的信件 JSON（4 条观察 + 证据）token 量明显大于折叠形状，
// DeepSeek-V4-Flash 偶发生成超 30s，超时预算与 coach 官方 chat 主面对齐到 45s。
const DEFAULT_REFLECTION_TIMEOUT_MS = 45_000;

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIReflectionLetterErrorCode => {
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
  input: AIReflectionLetterInput,
  generatedAt: string,
  latencyMs: number,
  error: AIReflectionLetterError,
  overrides: Partial<AIReflectionLetterResponse> = {},
  /** provider 层已捕获的思考（结构解析失败时保留），缺省不透传。 */
  reasoning?: string,
): AIReflectionLetterResponse => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    generatedAt,
    latencyMs,
    message: overrides.message ?? (error.message.trim() || '反思信生成失败'),
    ...(reasoning?.trim() ? { reasoning: reasoning.trim() } : {}),
    warnings: overrides.warnings ?? [],
    letter: overrides.letter ?? createEmptyAIReflectionLetterResult(),
    error,
  };
};

const buildPreflightError = (
  input: AIReflectionLetterInput,
  generatedAt: string,
  code: AIReflectionLetterErrorCode,
  message: string,
): AIReflectionLetterResponse =>
  buildFailureResult(input, generatedAt, 0, {
    code,
    retryable: false,
    message,
  });

// 评测线#8 防复发：观察文本中的统计数字经 weekPack 回验不符时，
// 去掉具体数字降级为线索级表述（方向性描述保留），并把该维度标记为 limited。
const demoteObservationToHintLevel = (
  text: string,
): string => text.replace(/\d+(?:\.\d+)?/g, 'N');

const verifyAndDemoteLetterObservations = (
  letter: ReturnType<typeof normalizeAIReflectionLetterResult>,
  weekPack: AIReflectionLetterInput['weekPack'],
): string[] => {
  const warnings: string[] = [];
  letter.observations = letter.observations.map((observation) => {
    const mismatches = verifyReflectionLetterNumbers(observation.text, weekPack);
    if (mismatches.length === 0) {
      return observation;
    }
    warnings.push(
      `观察「${observation.dimension}」的统计数字未通过本地数据核对（${mismatches.join('；')}），已降级为线索级表述`,
    );
    return {
      ...observation,
      text: demoteObservationToHintLevel(observation.text),
      dataStatus: 'limited' as const,
    };
  });
  return warnings;
};

const polishReflectionLetter = (
  letter: ReturnType<typeof normalizeAIReflectionLetterResult>,
): void => {
  letter.observations = letter.observations.map((observation) => ({
    ...observation,
    text: polishAssistantReplyStyle(observation.text),
  }));
  letter.suggestedAction = {
    title: polishAssistantReplyStyle(letter.suggestedAction.title),
    ...(typeof letter.suggestedAction.note === 'string'
      ? { note: polishAssistantReplyStyle(letter.suggestedAction.note) }
      : {}),
  };
  letter.lastWeekReviewComment = polishAssistantReplyStyle(letter.lastWeekReviewComment);
  letter.encouragement = polishAssistantReplyStyle(letter.encouragement);
};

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
  input: AIReflectionLetterInput,
  generatedAt: string,
  latencyMs: number,
  /** 结构解析失败时从错误对象读到的已累积思考，透传进失败结果（缺省不透传）。 */
  reasoning?: string,
  signal?: AbortSignal,
): AIReflectionLetterResponse => {
  if (isAIRunCancelledError(error, signal)) {
    return buildFailureResult(
      input,
      generatedAt,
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
      generatedAt,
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
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '反思信生成超时',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的反思信无法解析',
    }, {}, reasoning);
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合反思信结构的结果',
    }, {}, reasoning);
  }

  return buildFailureResult(input, generatedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '反思信请求失败',
  }, {}, reasoning);
};

export const generateReflectionLetterWithAI = async (
  input: AIReflectionLetterInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
    /** 流式 runId：存在时 provider 增量经 streamBridge 推送（尽力语义，不影响整段返回）。 */
    runId?: string | null;
  } = {},
): Promise<AIReflectionLetterResponse> => {
  const generatedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildFailureResult(input, generatedAt, 0, {
      code: 'unknown',
      retryable: false,
      message: 'Unsupported AI provider preset',
    });
  }

  if (!apiKey) {
    return buildPreflightError(input, generatedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, generatedAt, 'missing-base-url', '请先填写 Base URL');
  }

  if (!normalizedModel) {
    return buildPreflightError(input, generatedAt, 'missing-model', '请先填写模型名称');
  }

  if (
    !input.weekPack
    || !isValidCalendarDate(input.weekPack.weekStart)
    || !isValidCalendarDate(input.weekPack.weekEnd)
    || input.weekPack.weekStart > input.weekPack.weekEnd
  ) {
    return buildPreflightError(input, generatedAt, 'missing-input', '缺少有效的本周数据日期范围');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();

  return withRunCancellation(deps.runId, async (signal) => {
    // providerResult 提升到 try 外：归一化失败等 catch 路径也能取到已捕获的思考。
    let providerResult: ProviderParseSuccess | null = null;
    try {
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      const reflectionRequest: ProviderParseRequestWithStream = {
        providerPreset: input.providerPreset,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs: DEFAULT_REFLECTION_TIMEOUT_MS,
        // 流式是为增量上屏服务的：没有 runId 就没有订阅者，强制走整段路径省掉 SSE 分帧开销。
        enableStreaming: input.enableStreaming === true && Boolean(deps.runId),
        reasoningEffort: input.reasoningEffort,
        ...(signal ? { signal } : {}),
        systemPrompt: buildReflectionSystemPrompt(),
        userPrompt: buildReflectionUserPrompt(
          input.currentDate,
          input.timezone,
          input.weekPack,
          input.userRequest,
        ),
        schemaName: AI_REFLECTION_SCHEMA_NAME,
        schema: AI_REFLECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 2400,
        onDelta: buildOnDeltaFromRunId(deps.runId),
      };
      providerResult = await registry.get(preset.kind).parseInput(reflectionRequest);
      if (signal?.aborted) {
        throw new ProviderRunCancelledError();
      }

      const normalizedLetter = normalizeAIReflectionLetterResult(
        normalizeProviderRawResult(providerResult.rawResult),
        input.weekPack.coverage,
      );
      const reflectionWarnings = verifyAndDemoteLetterObservations(
        normalizedLetter,
        input.weekPack,
      );
      polishReflectionLetter(normalizedLetter);

      if (normalizedLetter.observations.length === 0
        || !normalizedLetter.suggestedAction.title) {
        if (deps.runId) {
          sendAIStreamDelta(deps.runId, { kind: 'error', payload: 'AI 返回的反思信缺少观察或建议行动' });
        }
        return buildFailureResult(input, generatedAt, Date.now() - startedAt, {
          code: 'invalid-schema',
          retryable: false,
          message: 'AI 返回的反思信缺少观察或建议行动',
        }, {
          surface: providerResult.surface,
          readiness: 'yellow',
          letter: normalizedLetter,
        }, providerResult.reasoning);
      }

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
        readiness: preset.readiness,
        generatedAt,
        latencyMs: Date.now() - startedAt,
        message: providerResult.message,
        ...(providerResult.reasoning?.trim() ? { reasoning: providerResult.reasoning.trim() } : {}),
        warnings: reflectionWarnings,
        letter: normalizedLetter,
        error: null,
      };
    } catch (error) {
      const cancelled = isAIRunCancelledError(error, signal);
      if (deps.runId) {
        sendAIStreamDelta(deps.runId, {
          kind: 'error',
          payload: cancelled
            ? AI_RUN_CANCELLED_MESSAGE
            : (error instanceof Error && error.message ? error.message : '反思信生成失败'),
        });
      }
      return normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: normalizedBaseUrl,
          model: normalizedModel,
        },
        generatedAt,
        Date.now() - startedAt,
        // providerResult 在手（如归一化失败）优先用它的思考；否则读错误对象上挂的思考。
        providerResult?.reasoning?.trim() || readErrorReasoning(error) || undefined,
        signal,
      );
    }
  });
};

import { isReflectionGenerationInFlight, runWithReflectionLock } from './reflectionLock';

export { isReflectionGenerationInFlight, runWithReflectionLock };

export const setupAIReflection = (): void => {
  ipcMain.removeHandler('ai:generate-reflection-letter');

  ipcMain.handle(
    'ai:generate-reflection-letter',
    async (_event, input: AIReflectionLetterInput, runId?: string) => {
      const locked = await runWithReflectionLock(async () => {
        const apiKey = getAiSecretStore().readApiKey();
        return await generateReflectionLetterWithAI(input, { apiKey, runId });
      });
      if (locked && typeof locked === 'object' && 'busy' in locked && locked.busy === true) {
        return buildFailureResult(input, new Date().toISOString(), 0, {
          code: 'unknown',
          retryable: true,
          message: '正在生成回顾信，请勿重复点击',
        });
      }
      return locked;
    },
  );
};
