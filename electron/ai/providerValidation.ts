import * as electron from 'electron';
import {
  getAIProviderPreset,
} from '../../src/shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../../src/shared/ai/endpointProfile';
import type {
  AIConnectionValidationError,
  AIConnectionValidationErrorCode,
  AIConnectionValidationInput,
  AIProviderCapabilityCheck,
  AIConnectionValidationResult,
  AIProviderCapabilityChecks,
  AIProviderCapabilities,
} from '../../src/shared/ai/providerTypes';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderValidationHttpError,
  type AIProviderRegistry,
} from './providerRegistry';

const { ipcMain } = electron;

const VALIDATION_TIMEOUT_MS = 10_000;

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

const cloneCapabilities = (
  capabilities: AIProviderCapabilities,
): AIProviderCapabilities => ({ ...capabilities });

const GATEWAY_RESTRICTION_WARNING =
  '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。';

const createCapabilityCheck = (
  available: boolean,
  level: AIProviderCapabilityCheck['level'],
  detail: string,
) => ({
  available,
  level,
  detail,
});

const buildDefaultCapabilityChecks = (
  capabilities: AIProviderCapabilities,
): AIProviderCapabilityChecks => ({
  structuredOutputs: capabilities.structuredOutputs
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试尚未验证结构化解析')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持严格结构化输出'),
  toolCalling: capabilities.toolCalling
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试尚未验证工具调用')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持工具调用'),
  streaming: capabilities.streaming
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独拉起流式响应')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持流式输出'),
  multiTurn: capabilities.multiTurn
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独验证多轮会话')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持多轮上下文'),
  chineseStable: capabilities.chineseStable
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持中文稳定性'),
});

const buildCapabilityChecks = (
  capabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
): AIProviderCapabilityChecks => ({
  structuredOutputs: surface === 'responses' && capabilities.structuredOutputs
    ? createCapabilityCheck(
      true,
      'verified',
      endpointTier === 'official'
        ? '已通过最小结构化解析探测'
        : '已通过最小结构化解析探测，但当前仍属于网关/兼容渠道',
    )
    : createCapabilityCheck(false, 'limited', '当前使用兼容回退链路，严格结构化输出按受限处理'),
  toolCalling: surface === 'responses' && endpointTier === 'official' && capabilities.toolCalling
    ? createCapabilityCheck(true, 'inferred', '当前按 Responses 主链能力处理，尚未单独做工具调用探测')
    : createCapabilityCheck(
      false,
      'limited',
      endpointTier === 'official'
        ? '当前使用兼容回退链路，工具调用按受限处理'
        : GATEWAY_RESTRICTION_WARNING,
    ),
  streaming: capabilities.streaming
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独拉起流式响应')
    : createCapabilityCheck(
      false,
      endpointTier === 'official' ? 'unsupported' : 'limited',
      endpointTier === 'official'
        ? '当前 provider preset 不宣称支持流式输出'
        : GATEWAY_RESTRICTION_WARNING,
    ),
  multiTurn: capabilities.multiTurn
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独验证多轮会话')
    : createCapabilityCheck(
      false,
      endpointTier === 'official' ? 'unsupported' : 'limited',
      endpointTier === 'official'
        ? '当前 provider preset 不宣称支持多轮上下文'
        : GATEWAY_RESTRICTION_WARNING,
    ),
  chineseStable: capabilities.chineseStable
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性')
    : createCapabilityCheck(
      false,
      endpointTier === 'official' ? 'unsupported' : 'limited',
      endpointTier === 'official'
        ? '当前 provider preset 不宣称支持中文稳定性'
        : GATEWAY_RESTRICTION_WARNING,
    ),
});

const buildEffectiveCapabilities = (
  presetCapabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
): AIProviderCapabilities => ({
  structuredOutputs: surface === 'responses',
  toolCalling: surface === 'responses' && endpointTier === 'official'
    ? presetCapabilities.toolCalling
    : false,
  streaming: endpointTier === 'official' ? presetCapabilities.streaming : false,
  multiTurn: endpointTier === 'official' ? presetCapabilities.multiTurn : false,
  chineseStable: endpointTier === 'official' ? presetCapabilities.chineseStable : false,
});

const buildProbeFailureCapabilities = (
  presetCapabilities: AIProviderCapabilities,
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
): AIProviderCapabilities => ({
  structuredOutputs: false,
  toolCalling: false,
  streaming: endpointTier === 'official' ? presetCapabilities.streaming : false,
  multiTurn: endpointTier === 'official' ? presetCapabilities.multiTurn : false,
  chineseStable: endpointTier === 'official' ? presetCapabilities.chineseStable : false,
});

const buildValidationWarnings = (
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
  surface: AIConnectionValidationResult['surface'],
  baseWarnings: string[] = [],
): string[] => {
  const warnings = [...baseWarnings];

  if (endpointTier === 'gateway') {
    warnings.push('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
    warnings.push(GATEWAY_RESTRICTION_WARNING);
  }

  if (endpointTier === 'custom') {
    warnings.push('当前 provider 属于自定义 OpenAI 兼容 endpoint，本次结果只代表这条 endpoint 的当前能力。');
    warnings.push(GATEWAY_RESTRICTION_WARNING);
  }

  if (surface === 'chat-completions') {
    warnings.push('当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。');
  }

  return Array.from(new Set(warnings));
};

const mapStatusCodeToErrorCode = (
  statusCode: number,
): AIConnectionValidationErrorCode => {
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
  input: AIConnectionValidationInput,
  overrides: Partial<AIConnectionValidationResult> & {
    error: AIConnectionValidationError;
  },
): AIConnectionValidationResult => {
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
    normalizedModel: normalizeOptionalString(input.model),
    secretVersion: normalizeSecretVersion(overrides.secretVersion),
    surface: overrides.surface ?? 'responses',
    readiness: overrides.readiness ?? 'red',
    capabilities: cloneCapabilities(
      overrides.capabilities
      ?? preset?.capabilities
      ?? {
        structuredOutputs: false,
        toolCalling: false,
        streaming: false,
        multiTurn: false,
        chineseStable: false,
      },
    ),
    capabilityChecks: overrides.capabilityChecks
      ?? buildDefaultCapabilityChecks(
        overrides.capabilities
        ?? preset?.capabilities
        ?? {
          structuredOutputs: false,
          toolCalling: false,
          streaming: false,
          multiTurn: false,
          chineseStable: false,
        },
    ),
    testedAt: overrides.testedAt ?? new Date().toISOString(),
    latencyMs: overrides.latencyMs ?? 0,
    message: overrides.message ?? '连接失败',
    warnings: overrides.warnings ?? buildValidationWarnings(
      overrides.endpointTier ?? endpointProfile.endpointTier,
      overrides.surface ?? 'responses',
      endpointProfile.warnings,
    ),
    error: overrides.error,
  };
};

const buildPreflightError = (
  input: AIConnectionValidationInput,
  code: AIConnectionValidationErrorCode,
  message: string,
  testedAt: string,
  secretVersion: number,
): AIConnectionValidationResult =>
  buildFailureResult(input, {
    testedAt,
    secretVersion,
    error: {
      code,
      retryable: false,
      message,
    },
  });

const normalizeThrownError = (
  error: unknown,
  input: AIConnectionValidationInput,
  testedAt: string,
  latencyMs: number,
  secretVersion: number,
): AIConnectionValidationResult => {
  if (error instanceof ProviderValidationHttpError) {
    const code = mapStatusCodeToErrorCode(error.statusCode);
    return buildFailureResult(input, {
      testedAt,
      latencyMs,
      secretVersion,
      surface: error.surface,
      error: {
        code,
        statusCode: error.statusCode,
        retryable: code === 'rate-limit' || code === 'server-error',
        message: error.message,
      },
    });
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildFailureResult(input, {
      testedAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'timeout',
        retryable: true,
        message: '连接超时',
      },
    });
  }

  return buildFailureResult(input, {
    testedAt,
    latencyMs,
    secretVersion,
    error: {
      code: 'network',
      retryable: true,
      message: error instanceof Error && error.message.trim()
        ? error.message
        : '网络连接失败',
    },
  });
};

export const validateAIConnection = async (
  input: AIConnectionValidationInput,
  deps: {
    apiKey?: string | null;
    secretVersion?: number;
    now?: () => string;
    fetchImpl?: typeof fetch;
    registry?: AIProviderRegistry;
  } = {},
): Promise<AIConnectionValidationResult> => {
  const testedAt = deps.now?.() ?? new Date().toISOString();
  const apiKey = normalizeOptionalString(deps.apiKey);
  const secretVersion = normalizeSecretVersion(deps.secretVersion);
  const normalizedBaseUrl = normalizeBaseUrl(input.baseUrl);
  const normalizedModel = normalizeOptionalString(input.model);
  const preset = getAIProviderPreset(input.providerPreset);
  const endpointProfile = resolveAIEndpointProfile(
    input.providerPreset,
    normalizedBaseUrl,
  );

  if (!preset) {
    return buildFailureResult(input, {
      testedAt,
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
      testedAt,
      secretVersion,
    );
  }

  if (!normalizedBaseUrl) {
    return buildPreflightError(
      input,
      'missing-base-url',
      '请先填写 Base URL',
      testedAt,
      secretVersion,
    );
  }

  if (!normalizedModel) {
    return buildPreflightError(
      input,
      'missing-model',
      '请先填写模型名称',
      testedAt,
      secretVersion,
    );
  }

  const registry = deps.registry ?? createProviderRegistry({
    fetchImpl: deps.fetchImpl,
  });
  const adapter = registry.get(preset.kind);
  const startedAt = Date.now();

  try {
    const providerResult = await adapter.validateConnection({
      providerPreset: input.providerPreset,
      baseUrl: normalizedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs: VALIDATION_TIMEOUT_MS,
    });

    let parseSurface = providerResult.surface;

    try {
      const parseProbe = await adapter.parseInput({
        providerPreset: input.providerPreset,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs: VALIDATION_TIMEOUT_MS,
        enableStreaming: false,
        systemPrompt: 'Return JSON that strictly matches the provided schema.',
        userPrompt: 'Return {"ok":true}.',
        schemaName: 'validation_probe',
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: {
              type: 'boolean',
            },
          },
          required: ['ok'],
        },
      });

      parseSurface = parseProbe.surface;
    } catch (error) {
      const probeFailure = normalizeThrownError(
        error,
        {
          ...input,
          baseUrl: normalizedBaseUrl,
          model: normalizedModel,
        },
        testedAt,
        Date.now() - startedAt,
        secretVersion,
      );
      const probeFailureCapabilities = buildProbeFailureCapabilities(
        cloneCapabilities(preset.capabilities),
        endpointProfile.endpointTier,
      );

      return {
        ...probeFailure,
        endpointTier: endpointProfile.endpointTier,
        capabilities: probeFailureCapabilities,
        capabilityChecks: buildCapabilityChecks(
          probeFailureCapabilities,
          probeFailure.surface,
          endpointProfile.endpointTier,
        ),
        message: '结构化解析探测失败',
        warnings: buildValidationWarnings(
          endpointProfile.endpointTier,
          probeFailure.surface,
          endpointProfile.warnings,
        ),
      };
    }

    const isFallbackSurface = parseSurface === 'chat-completions';
    const capabilities = buildEffectiveCapabilities(
      cloneCapabilities(preset.capabilities),
      parseSurface,
      endpointProfile.endpointTier,
    );

    const readiness = isFallbackSurface || endpointProfile.endpointTier !== 'official'
      ? 'yellow'
      : preset.readiness;

    return {
      ok: true,
      providerPreset: input.providerPreset,
      providerKind: preset.kind,
      endpointTier: endpointProfile.endpointTier,
      normalizedBaseUrl,
      normalizedModel,
      secretVersion,
      surface: parseSurface,
      readiness,
      capabilities,
      capabilityChecks: buildCapabilityChecks(
        capabilities,
        parseSurface,
        endpointProfile.endpointTier,
      ),
      testedAt,
      latencyMs: Date.now() - startedAt,
      message: providerResult.message,
      warnings: buildValidationWarnings(
        endpointProfile.endpointTier,
        parseSurface,
        endpointProfile.warnings,
      ),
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
      testedAt,
      Date.now() - startedAt,
      secretVersion,
    );
  }
};

export const setupAIProviderValidation = (): void => {
  ipcMain.removeHandler('ai:validate-connection');

  ipcMain.handle(
    'ai:validate-connection',
    async (_event, input: AIConnectionValidationInput) => {
      const secretStore = getAiSecretStore();
      const apiKey = secretStore.readApiKey();
      return validateAIConnection(input, {
        apiKey,
        secretVersion: secretStore.getStatus().secretVersion,
      });
    },
  );
};
