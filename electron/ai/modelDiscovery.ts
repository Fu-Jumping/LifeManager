import * as electron from 'electron';
import { assertMainWindowSender } from '../ipcSenderGuard';
import { resolveAIEndpointProfile } from '../../src/shared/ai/endpointProfile';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { excludeNonChatModels } from '../../src/shared/ai/modelIdClassification';
import type {
  AIConnectionValidationError,
  AIConnectionValidationErrorCode,
  AIModelDiscoveryInput,
  AIModelDiscoveryResult,
} from '../../src/shared/ai/providerTypes';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';
import { getAiSecretStore } from './secretStore';
import { formatSafeErrorSnippet, validateAiProviderBaseUrl } from './networkSafety';
import { INVALID_API_KEY_CHARS_MESSAGE, isByteStringHeaderError } from './providers/httpTransport';

const { ipcMain } = electron;

const MODEL_DISCOVERY_TIMEOUT_MS = 10_000;

const normalizeOptionalString = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
};

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const normalizeSecretVersion = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : 0;

const mapStatusCodeToErrorCode = (
  statusCode: number,
): AIConnectionValidationErrorCode => {
  if (statusCode === 400 || statusCode === 405 || statusCode === 422) {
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
  if (statusCode === 408) {
    return 'timeout';
  }
  if (statusCode === 429) {
    return 'rate-limit';
  }
  if (statusCode >= 500) {
    return 'server-error';
  }

  return 'unknown';
};

const buildWarnings = (
  endpointTier: NonNullable<AIModelDiscoveryResult['endpointTier']>,
  baseWarnings: string[],
): string[] => {
  const warnings = [...baseWarnings];

  if (endpointTier === 'gateway') {
    warnings.push('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
  }

  if (endpointTier === 'custom') {
    warnings.push('当前 provider 属于自定义 OpenAI 兼容 endpoint，本次结果只代表这条 endpoint 的当前能力。');
  }

  return Array.from(new Set(warnings));
};

const buildFailureResult = (
  input: AIModelDiscoveryInput,
  overrides: Partial<AIModelDiscoveryResult> & {
    error: AIConnectionValidationError;
  },
): AIModelDiscoveryResult => {
  const preset = getAIProviderPreset(input.providerPreset);
  const endpointProfile = resolveAIEndpointProfile(
    input.providerPreset,
    input.baseUrl,
  );

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    endpointTier: overrides.endpointTier ?? endpointProfile.endpointTier,
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    secretVersion: normalizeSecretVersion(overrides.secretVersion),
    discoveredAt: overrides.discoveredAt ?? new Date().toISOString(),
    latencyMs: overrides.latencyMs ?? 0,
    message: overrides.message ?? '模型探测失败',
    warnings: overrides.warnings ?? buildWarnings(
      overrides.endpointTier ?? endpointProfile.endpointTier,
      endpointProfile.warnings,
    ),
    models: overrides.models ?? [],
    error: overrides.error,
  };
};

const buildPreflightError = (
  input: AIModelDiscoveryInput,
  code: AIConnectionValidationErrorCode,
  message: string,
  discoveredAt: string,
  secretVersion: number,
): AIModelDiscoveryResult =>
  buildFailureResult(input, {
    discoveredAt,
    secretVersion,
    error: {
      code,
      retryable: false,
      message,
    },
  });

const normalizeThrownError = (
  error: unknown,
  input: AIModelDiscoveryInput,
  discoveredAt: string,
  latencyMs: number,
  secretVersion: number,
): AIModelDiscoveryResult => {
  if (error instanceof ProviderRunCancelledError) {
    return buildFailureResult(input, {
      discoveredAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'unknown',
        retryable: false,
        message: '已取消模型探测',
      },
    });
  }

  if (error instanceof ProviderValidationHttpError) {
    const code = mapStatusCodeToErrorCode(error.statusCode);
    return buildFailureResult(input, {
      discoveredAt,
      latencyMs,
      secretVersion,
      error: {
        code,
        statusCode: error.statusCode,
        retryable: code === 'rate-limit' || code === 'timeout' || (code === 'server-error' && error.statusCode !== 501),
        message: error.message,
      },
    });
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildFailureResult(input, {
      discoveredAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'timeout',
        retryable: true,
        message: '模型探测超时',
      },
    });
  }

  if (error instanceof Error && error.message === 'bad-response') {
    return buildFailureResult(input, {
      discoveredAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'bad-response',
        retryable: false,
        message: '模型列表响应格式无效',
      },
    });
  }

  if (isByteStringHeaderError(error)) {
    return buildFailureResult(input, {
      discoveredAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'bad-request',
        retryable: false,
        message: INVALID_API_KEY_CHARS_MESSAGE,
      },
    });
  }

  return buildFailureResult(input, {
    discoveredAt,
    latencyMs,
    secretVersion,
    error: {
      code: 'network',
      retryable: true,
      message: error instanceof Error && error.message.trim()
        ? error.message
        : '模型探测失败',
    },
  });
};

export const discoverAIModels = async (
  input: AIModelDiscoveryInput,
  deps: {
    apiKey?: string | null;
    secretVersion?: number;
    now?: () => string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    registry?: AIProviderRegistry;
  } = {},
): Promise<AIModelDiscoveryResult> => {
  const discoveredAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const secretVersion = normalizeSecretVersion(deps.secretVersion);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const preset = getAIProviderPreset(input.providerPreset);
  const endpointProfile = resolveAIEndpointProfile(
    input.providerPreset,
    normalizedBaseUrl,
  );

  if (!preset) {
    return buildFailureResult(input, {
      discoveredAt,
      secretVersion,
      error: {
        code: 'unknown',
        retryable: false,
        message: 'Unsupported AI provider preset',
      },
    });
  }

  if (!apiKey) {
    return buildPreflightError(
      input,
      'missing-api-key',
      '请先保存 API Key',
      discoveredAt,
      secretVersion,
    );
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(
      input,
      'missing-base-url',
      '请先填写 Base URL',
      discoveredAt,
      secretVersion,
    );
  }

  let validatedBaseUrl: string;
  try {
    validatedBaseUrl = validateAiProviderBaseUrl(normalizedBaseUrl);
  } catch (err) {
    return buildPreflightError(
      input,
      'bad-request',
      err instanceof Error ? err.message : 'Base URL 格式无效',
      discoveredAt,
      secretVersion,
    );
  }

  const registry = deps.registry ?? createProviderRegistry({
    fetchImpl: deps.fetchImpl,
  });
  const adapter = registry.get(preset.kind);
  const startedAt = Date.now();

  try {
    const discovered = await adapter.listModels({
      providerPreset: input.providerPreset,
      baseUrl: validatedBaseUrl,
      apiKey,
      timeoutMs: MODEL_DISCOVERY_TIMEOUT_MS,
      signal: deps.signal,
    });
    // 嵌入/重排/语音/生图等非对话模型在发现环节直接过滤。
    const models = excludeNonChatModels(discovered);
    const discoveryWarnings = [...endpointProfile.warnings];
    if (input.providerPreset === 'azure-openai' && models.length > 0) {
      discoveryWarnings.push(
        'Azure 模型列表通常返回基础模型名称，请确认实际填入的是资源中已创建的部署名称。',
      );
    }

    return {
      ok: true,
      providerPreset: input.providerPreset,
      providerKind: preset.kind,
      endpointTier: endpointProfile.endpointTier,
      normalizedBaseUrl,
      secretVersion,
      discoveredAt,
      latencyMs: Date.now() - startedAt,
      message: models.length > 0
        ? `已发现 ${models.length} 个可选模型`
        : '未发现可选模型，可继续手动填写',
      warnings: buildWarnings(endpointProfile.endpointTier, discoveryWarnings),
      models,
      error: null,
    };
  } catch (error) {
    if (error instanceof ProviderRunCancelledError) {
      return normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: normalizedBaseUrl,
        },
        discoveredAt,
        Date.now() - startedAt,
        secretVersion,
      );
    }
    const sanitizedError = error instanceof Error
      ? new Error(formatSafeErrorSnippet(error.message, [apiKey]), { cause: error })
      : error;
    if (error instanceof ProviderValidationHttpError) {
      return normalizeThrownError(
        new ProviderValidationHttpError(
          error.statusCode,
          formatSafeErrorSnippet(error.message, [apiKey]),
          error.surface,
        ),
        {
          ...input,
          baseUrl: normalizedBaseUrl,
        },
        discoveredAt,
        Date.now() - startedAt,
        secretVersion,
      );
    }
    return normalizeThrownError(
      sanitizedError,
      {
        ...input,
        baseUrl: normalizedBaseUrl,
      },
      discoveredAt,
      Date.now() - startedAt,
      secretVersion,
    );
  }
};

const isValidModelDiscoveryInput = (value: unknown): value is AIModelDiscoveryInput => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as { providerPreset?: unknown; baseUrl?: unknown };
  if (typeof record.providerPreset !== 'string' || !record.providerPreset.trim()) {
    return false;
  }
  if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
    return false;
  }
  return true;
};

const activeModelDiscoveryControllers = new Map<number, AbortController>();

export const setupAIModelDiscovery = (): void => {
  ipcMain.removeHandler('ai:list-models');

  ipcMain.handle(
    'ai:list-models',
    async (event, input: AIModelDiscoveryInput) => {
      assertMainWindowSender(event, 'ai:list-models');
      if (!isValidModelDiscoveryInput(input)) {
        return buildPreflightError(
          { providerPreset: 'openai' },
          'bad-request',
          '模型探测参数无效',
          new Date().toISOString(),
          0,
        );
      }
      const senderId = event.sender?.id ?? 0;
      activeModelDiscoveryControllers.get(senderId)?.abort();
      const controller = new AbortController();
      activeModelDiscoveryControllers.set(senderId, controller);
      try {
        const secretStore = getAiSecretStore();
        const apiKey = secretStore.readApiKey(input.providerPreset);
        return await discoverAIModels(input, {
          apiKey,
          secretVersion: secretStore.getStatus(input.providerPreset).secretVersion,
          signal: controller.signal,
        });
      } finally {
        if (activeModelDiscoveryControllers.get(senderId) === controller) {
          activeModelDiscoveryControllers.delete(senderId);
        }
      }
    },
  );
};
