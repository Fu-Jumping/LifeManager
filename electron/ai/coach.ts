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
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';

const { ipcMain } = electron;

const DEFAULT_COACH_TIMEOUT_MS = 20_000;
const OFFICIAL_CHAT_PRIMARY_COACH_TIMEOUT_MS = 45_000;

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
    message: overrides.message ?? '学业陪跑生成失败',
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

const normalizeThrownError = (
  error: unknown,
  input: AIAssistantCoachInput,
  coachedAt: string,
  latencyMs: number,
): AIAssistantCoachResponse => {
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
    );
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'timeout',
      retryable: true,
      message: '学业陪跑生成超时',
    });
  }

  if (error instanceof Error && error.message === 'invalid-json') {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'invalid-json',
      retryable: false,
      message: 'AI 返回的陪跑结果无法解析',
    });
  }

  if (error instanceof Error && error.message === 'invalid-schema') {
    return buildFailureResult(input, coachedAt, latencyMs, {
      code: 'invalid-schema',
      retryable: false,
      message: 'AI 返回了不符合项目结构的陪跑结果',
    });
  }

  return buildFailureResult(input, coachedAt, latencyMs, {
    code: 'network',
    retryable: true,
    message:
      error instanceof Error && error.message.trim()
        ? error.message
        : '学业陪跑请求失败',
  });
};

export const coachWithAI = async (
  input: AIAssistantCoachInput,
  deps: {
    apiKey?: string | null;
    now?: () => string;
    registry?: AIProviderRegistry;
  } = {},
): Promise<AIAssistantCoachResponse> => {
  const coachedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const enableStreaming = normalizeBoolean(input.enableStreaming);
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

  try {
    const providerResult = await registry.get(preset.kind).parseInput({
      providerPreset: input.providerPreset,
      baseUrl: normalizedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs,
      enableStreaming,
      reasoningEffort: input.reasoningEffort,
      systemPrompt: buildAIAssistantCoachSystemPrompt(),
      userPrompt: buildAIAssistantCoachUserPrompt(
        normalizedInput,
        input.context,
        input.contextPack,
      ),
      schemaName: AI_ASSISTANT_COACH_SCHEMA_NAME,
      schema: AI_ASSISTANT_COACH_JSON_SCHEMA as unknown as Record<string, unknown>,
    });

    const normalizedPayload = normalizeAIAssistantCoachResult(
      normalizeProviderRawResult(providerResult.rawResult),
    );
    const usedFallbackSurface = isProviderFallbackSurface(
      input.providerPreset,
      providerResult.surface,
    );
    const warnings = usedFallbackSurface
      ? ['当前 provider 使用兼容回退链路，陪跑建议的结构化稳定性较弱。']
      : [];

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
      warnings,
      coached: normalizedPayload,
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
      coachedAt,
      Date.now() - startedAt,
    );
  }
};

export const setupAICoach = (): void => {
  ipcMain.removeHandler('ai:coach');

  ipcMain.handle(
    'ai:coach',
    async (_event, input: AIAssistantCoachInput) => {
      const apiKey = getAiSecretStore().readApiKey();
      return coachWithAI(input, { apiKey });
    },
  );
};
