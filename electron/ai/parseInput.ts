import * as electron from 'electron';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import {
  buildAIAssistantSystemPrompt,
  buildAIAssistantUserPrompt,
} from '../../src/shared/ai/prompts';
import {
  AI_ASSISTANT_PARSE_JSON_SCHEMA,
  AI_ASSISTANT_PARSE_SCHEMA_NAME,
  createEmptyAIAssistantParsePayload,
  normalizeAIAssistantParsePayload,
} from '../../src/shared/ai/schemas';
import type {
  AIAssistantParseError,
  AIAssistantParseErrorCode,
  AIAssistantParseInput,
  AIAssistantParseResult,
} from '../../src/types/ai';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';

const { ipcMain } = electron;

const PARSE_TIMEOUT_MS = 20_000;

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const normalizeBoolean = (value: unknown): boolean => value === true;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const mapStatusCodeToErrorCode = (
  statusCode: number,
  message: string,
): AIAssistantParseErrorCode => {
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
  input: AIAssistantParseInput,
  parsedAt: string,
  latencyMs: number,
  error: AIAssistantParseError,
  overrides: Partial<AIAssistantParseResult> = {},
): AIAssistantParseResult => {
  const preset = getAIProviderPreset(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    parsedAt,
    latencyMs,
    message: overrides.message ?? '解析失败',
    warnings: overrides.warnings ?? [],
    parsed: overrides.parsed ?? createEmptyAIAssistantParsePayload(),
    error,
  };
};

const buildPreflightError = (
  input: AIAssistantParseInput,
  parsedAt: string,
  code: AIAssistantParseErrorCode,
  message: string,
): AIAssistantParseResult =>
  buildFailureResult(input, parsedAt, 0, {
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
  input: AIAssistantParseInput,
  parsedAt: string,
  latencyMs: number,
): AIAssistantParseResult => {
  if (error instanceof ProviderValidationHttpError) {
    const code = mapStatusCodeToErrorCode(error.statusCode, error.message);
    return buildFailureResult(
      input,
      parsedAt,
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
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '解析超时',
    });
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的结构化结果无法解析',
    });
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, parsedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合项目结构的结果',
    });
  }

  return buildFailureResult(input, parsedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '解析请求失败',
  });
};

export const parseAIInput = async (
  input: AIAssistantParseInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
  } = {},
): Promise<AIAssistantParseResult> => {
  const parsedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const enableStreaming = normalizeBoolean(input.enableStreaming);
  const normalizedInput = normalizeOptionalString(input.input);
  const preset = getAIProviderPreset(input.providerPreset);

  if (!preset) {
    return buildFailureResult(input, parsedAt, 0, {
      code: 'unknown',
      retryable: false,
      message: 'Unsupported AI provider preset',
    });
  }

  if (!apiKey) {
    return buildPreflightError(input, parsedAt, 'missing-api-key', '请先保存 API Key');
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(input, parsedAt, 'missing-base-url', '请先填写 Base URL');
  }

  if (!normalizedModel) {
    return buildPreflightError(input, parsedAt, 'missing-model', '请先填写模型名称');
  }

  if (!normalizedInput) {
    return buildPreflightError(input, parsedAt, 'missing-input', '请输入你想让 AI 整理的内容');
  }

  const registry = deps.registry ?? createProviderRegistry();
  const startedAt = Date.now();

  try {
    const providerResult = await registry.get(preset.kind).parseInput({
      providerPreset: input.providerPreset,
      baseUrl: normalizedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs: PARSE_TIMEOUT_MS,
      enableStreaming,
      systemPrompt: buildAIAssistantSystemPrompt(),
      userPrompt: buildAIAssistantUserPrompt(normalizedInput, input.context),
      schemaName: AI_ASSISTANT_PARSE_SCHEMA_NAME,
      schema: AI_ASSISTANT_PARSE_JSON_SCHEMA as unknown as Record<string, unknown>,
    });

    const normalizedPayload = normalizeAIAssistantParsePayload(
      normalizeProviderRawResult(providerResult.rawResult),
    );
    const usedFallbackSurface = providerResult.surface === 'chat-completions';
    const warnings = usedFallbackSurface
      ? ['当前 provider 使用兼容回退链路，结构化稳定性较弱。']
      : [];

    return {
      ok: true,
      providerPreset: input.providerPreset,
      providerKind: preset.kind,
      normalizedBaseUrl,
      normalizedModel,
      surface: providerResult.surface,
      readiness: usedFallbackSurface ? 'yellow' : preset.readiness,
      parsedAt,
      latencyMs: Date.now() - startedAt,
      message: providerResult.message,
      warnings,
      parsed: normalizedPayload,
      error: null,
    };
  } catch (error) {
    return normalizeThrownError(
      error,
      {
        ...input,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        input: normalizedInput,
      },
      parsedAt,
      Date.now() - startedAt,
    );
  }
};

export const setupAIInputParsing = (): void => {
  ipcMain.removeHandler('ai:parse-input');

  ipcMain.handle(
    'ai:parse-input',
    async (_event, input: AIAssistantParseInput) => {
      const apiKey = getAiSecretStore().readApiKey();
      return parseAIInput(input, { apiKey });
    },
  );
};
