import * as electron from 'electron';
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
import {
  createProviderRegistry,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';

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

const normalizeThrownError = (
  error: unknown,
  input: AIReflectionLetterInput,
  generatedAt: string,
  latencyMs: number,
): AIReflectionLetterResponse => {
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
    );
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '反思信生成超时',
    });
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的反思信无法解析',
    });
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, generatedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合反思信结构的结果',
    });
  }

  return buildFailureResult(input, generatedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '反思信请求失败',
  });
};

export const generateReflectionLetterWithAI = async (
  input: AIReflectionLetterInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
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

  if (!input.weekPack || !input.weekPack.weekStart) {
    return buildPreflightError(input, generatedAt, 'missing-input', '缺少本周数据汇总');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();

  try {
    const providerResult = await registry.get(preset.kind).parseInput({
      providerPreset: input.providerPreset,
      baseUrl: normalizedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs: DEFAULT_REFLECTION_TIMEOUT_MS,
      enableStreaming: input.enableStreaming === true,
      reasoningEffort: input.reasoningEffort,
      systemPrompt: buildReflectionSystemPrompt(),
      userPrompt: buildReflectionUserPrompt(
        input.currentDate,
        input.timezone,
        input.weekPack,
        input.userRequest,
      ),
      schemaName: AI_REFLECTION_SCHEMA_NAME,
      schema: AI_REFLECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
    });

    const normalizedLetter = normalizeAIReflectionLetterResult(
      normalizeProviderRawResult(providerResult.rawResult),
      input.weekPack.coverage,
    );

    if (normalizedLetter.observations.length === 0
      || !normalizedLetter.suggestedAction.title) {
      return buildFailureResult(input, generatedAt, Date.now() - startedAt, {
        code: 'invalid-schema',
        retryable: false,
        message: 'AI 返回的反思信缺少观察或建议行动',
      }, {
        surface: providerResult.surface,
        readiness: 'yellow',
        letter: normalizedLetter,
      });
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
      warnings: [],
      letter: normalizedLetter,
      error: null,
    };
  } catch (error) {
    return normalizeThrownError(
      error,
      {
        ...input,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
      },
      generatedAt,
      Date.now() - startedAt,
    );
  }
};

export const setupAIReflection = (): void => {
  ipcMain.removeHandler('ai:generate-reflection-letter');

  ipcMain.handle(
    'ai:generate-reflection-letter',
    async (_event, input: AIReflectionLetterInput) => {
      const apiKey = getAiSecretStore().readApiKey();
      return generateReflectionLetterWithAI(input, { apiKey });
    },
  );
};
