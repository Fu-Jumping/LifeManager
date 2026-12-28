import * as electron from 'electron';
import { assertMainWindowSender } from '../ipcSenderGuard';
import { getAIProviderPreset } from '../../src/shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../../src/shared/ai/endpointProfile';
import {
  clearModelNativeToolCapabilityCache,
  resolveAgentModelToolProfile,
} from '../../src/shared/ai/agentModelCapabilities';
import {
  getProviderPrimarySurface,
  isProviderFallbackSurface,
} from '../../src/shared/ai/surfacePolicy';
import type {
  AIConnectionValidationError,
  AIConnectionValidationErrorCode,
  AIConnectionValidationInput,
  AIConnectionValidationResult,
  AIProviderCapabilities,
  AIProviderCapabilityCheck,
  AIProviderCapabilityChecks,
} from '../../src/shared/ai/providerTypes';
import { getAiSecretStore } from './secretStore';
import {
  createProviderRegistry,
  ProviderRunCancelledError,
  ProviderValidationHttpError,
  type AIProviderAdapter,
  type AIProviderRegistry,
} from './providerRegistry';
import {
  fetchWithPinnedDns,
  formatSafeErrorSnippet,
  isRedirectStatus,
  readBoundedJson,
  readBoundedText,
  resolveAndAssertSafeUrl,
  validateAiProviderBaseUrl,
  type HostLookupFn,
  type ResolvedHostAddress,
} from './networkSafety';
import {
  INVALID_API_KEY_CHARS_MESSAGE,
  createLinkedAbortSignal,
  isByteStringHeaderError,
  joinEndpointPath,
} from './providers/httpTransport';

const MAX_VALIDATION_RESPONSE_BYTES = 2 * 1024 * 1024;

const { ipcMain } = electron;

const VALIDATION_TIMEOUT_MS = 10_000;
const CHAT_PRIMARY_PARSE_PROBE_TIMEOUT_MS = 20_000;
const GATEWAY_RESTRICTION_WARNING =
  '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。';

type ProbedOfficialCapabilityKey =
  | 'toolCalling'
  | 'streaming'
  | 'chineseStable';

type OfficialCapabilityProbeChecks = Record<
  ProbedOfficialCapabilityKey,
  AIProviderCapabilityCheck
>;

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

const createCapabilityCheck = (
  available: boolean,
  level: AIProviderCapabilityCheck['level'],
  detail: string,
): AIProviderCapabilityCheck => ({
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
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试尚未单独拉起流式响应')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持流式输出'),
  multiTurn: capabilities.multiTurn
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试尚未单独验证多轮会话')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持多轮上下文'),
  chineseStable: capabilities.chineseStable
    ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试尚未单独验证中文稳定性')
    : createCapabilityCheck(false, 'unsupported', '当前 provider preset 不宣称支持中文稳定性'),
});

const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
};

const parseErrorMessage = async (
  response: Response,
  apiKey?: string | null,
): Promise<string> => {
  try {
    const raw = await readBoundedText(response, 64 * 1024);
    try {
      const data = JSON.parse(raw) as {
        error?: { message?: string };
        message?: string;
      };
      const candidate = data.error?.message?.trim()
        || data.message?.trim()
        || raw.trim()
        || response.statusText
        || 'Unknown provider error';
      return formatSafeErrorSnippet(candidate, [apiKey]);
    } catch {
      return formatSafeErrorSnippet(raw || response.statusText || 'Unknown provider error', [apiKey]);
    }
  } catch {
    return response.statusText || 'Unknown provider error';
  }
};

const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  options?: { externalSignal?: AbortSignal; lookupHost?: HostLookupFn },
): Promise<Response> => {
  const shouldCheckDns = Boolean(options?.lookupHost) || fetchImpl === globalThis.fetch;
  let pinnedAddresses: readonly ResolvedHostAddress[] = [];
  if (shouldCheckDns) {
    try {
      pinnedAddresses = await resolveAndAssertSafeUrl(url, {
        mode: 'ai-provider',
        lookupHost: options?.lookupHost,
      });
    } catch (dnsError) {
      throw new ProviderValidationHttpError(
        403,
        dnsError instanceof Error ? dnsError.message : 'AI 服务域名解析不安全，已拦截请求。',
        'responses',
      );
    }
  }

  const linked = createLinkedAbortSignal(
    createAbortSignal(timeoutMs),
    options?.externalSignal,
  );
  const serializedBody = JSON.stringify(body);
  const usePinnedFetch = fetchImpl === globalThis.fetch && pinnedAddresses.length > 0;
  try {
    if (options?.externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headers,
    };
    const response = usePinnedFetch
      ? await fetchWithPinnedDns(
          url,
          {
            method: 'POST',
            headers: requestHeaders,
            body: serializedBody,
            signal: linked.signal,
          },
          pinnedAddresses,
        )
      : await fetchImpl(url, {
          method: 'POST',
          redirect: 'manual',
          headers: requestHeaders,
          body: serializedBody,
          signal: linked.signal,
        });
    if (isRedirectStatus(response.status)) {
      void response.body?.cancel?.().catch(() => undefined);
      throw new ProviderValidationHttpError(
        response.status,
        'AI 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
        'responses',
      );
    }
    return response;
  } catch (error) {
    if (error instanceof ProviderValidationHttpError) {
      throw error;
    }
    if (error instanceof ProviderRunCancelledError || options?.externalSignal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    if (isByteStringHeaderError(error)) {
      throw new ProviderValidationHttpError(400, INVALID_API_KEY_CHARS_MESSAGE, 'responses');
    }
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('timeout');
    }

    throw new Error('network:responses');
  } finally {
    linked.dispose();
  }
};

const buildAuthHeaders = (
  providerKind: AIConnectionValidationResult['providerKind'],
  apiKey: string,
): Record<string, string> =>
  providerKind === 'azure-openai'
    ? { 'api-key': apiKey }
    : { Authorization: `Bearer ${apiKey}` };

const toRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const toString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const containsChineseText = (value: string): boolean =>
  /[\u3400-\u9fff]/u.test(value);

const supportsResponsesTooling = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
): boolean => getProviderPrimarySurface(providerPreset) === 'responses';

const getParseProbeTimeoutMs = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
): number => {
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.endpointTier === 'official' && preset.primarySurface === 'chat-completions') {
    return CHAT_PRIMARY_PARSE_PROBE_TIMEOUT_MS;
  }

  return VALIDATION_TIMEOUT_MS;
};

const buildUnsupportedProbeCheck = (
  label: string,
  detail: string,
): AIProviderCapabilityCheck =>
  createCapabilityCheck(false, 'unsupported', `${label}探测未通过：${detail}`);

const buildUnverifiedProbeCheck = (
  label: string,
  detail: string,
): AIProviderCapabilityCheck =>
  createCapabilityCheck(false, 'unverified', `${label}探测未完成：${detail}`);

const buildProbeFailureCheck = (
  label: string,
  error: unknown,
  apiKey?: string | null,
): AIProviderCapabilityCheck => {
  if (error instanceof ProviderValidationHttpError) {
    const detail = formatSafeErrorSnippet(error.message, [apiKey]) || `HTTP ${error.statusCode}`;
    return [400, 404, 405, 422, 501].includes(error.statusCode)
      ? buildUnsupportedProbeCheck(label, detail)
      : buildUnverifiedProbeCheck(label, detail);
  }

  if (error instanceof Error && error.message === 'timeout') {
    return buildUnverifiedProbeCheck(label, '请求超时');
  }

  if (error instanceof Error && error.message.trim()) {
    return buildUnverifiedProbeCheck(label, formatSafeErrorSnippet(error.message, [apiKey]));
  }

  return buildUnverifiedProbeCheck(label, '网络探测失败');
};

const probeStreamingCapability = async (
  adapter: AIProviderAdapter,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
  },
): Promise<AIProviderCapabilityCheck> => {
  try {
    const result = await adapter.parseInput({
      ...request,
      timeoutMs: VALIDATION_TIMEOUT_MS,
      enableStreaming: true,
      systemPrompt: 'Return JSON that strictly matches the provided schema.',
      userPrompt: 'Return {"mode":"streaming-ok"}.',
      schemaName: 'streaming_probe',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: {
            type: 'string',
          },
        },
        required: ['mode'],
      },
    });
    const rawResult = toRecord(result.rawResult);

    return rawResult?.mode === 'streaming-ok'
      ? createCapabilityCheck(true, 'verified', '已通过最小流式响应探测')
      : buildUnsupportedProbeCheck('流式输出', '返回内容不符合预期');
  } catch (error) {
    return buildProbeFailureCheck('流式输出', error, request.apiKey);
  }
};

const probeChineseStableCapability = async (
  adapter: AIProviderAdapter,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
  },
): Promise<AIProviderCapabilityCheck> => {
  try {
    const result = await adapter.parseInput({
      ...request,
      timeoutMs: VALIDATION_TIMEOUT_MS,
      enableStreaming: false,
      systemPrompt: '请严格返回符合 schema 的 JSON，不要添加额外字段。',
      userPrompt: '请只返回一个 JSON 对象，其中 text 字段用简体中文写一个短语，表达“中文稳定”。',
      schemaName: 'chinese_probe',
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: {
            type: 'string',
          },
        },
        required: ['text'],
      },
    });
    const rawResult = toRecord(result.rawResult);
    const text = toString(rawResult?.text).trim();

    return containsChineseText(text)
      ? createCapabilityCheck(true, 'verified', '已通过最小中文输出探测')
      : buildUnsupportedProbeCheck('中文稳定性', '返回内容没有稳定落在中文文本');
  } catch (error) {
    return buildProbeFailureCheck('中文稳定性', error, request.apiKey);
  }
};

const probeToolCallingCapability = async (
  fetchImpl: typeof fetch,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
    lookupHost?: HostLookupFn;
  },
): Promise<AIProviderCapabilityCheck> => {
  try {
    const profile = resolveAgentModelToolProfile(
      request.providerPreset,
      request.model,
      request.baseUrl,
    );
    const response = await postJson(
      fetchImpl,
      joinEndpointPath(request.baseUrl, '/responses'),
      buildAuthHeaders(request.providerKind, request.apiKey),
      {
        model: request.model,
        input: 'Call the validation_probe_tool function with {"ok":true}.',
        max_output_tokens: profile.supportsReasoningEffort ? 512 : 64,
        tool_choice: {
          type: 'function',
          name: 'validation_probe_tool',
        },
        tools: [
          {
            type: 'function',
            name: 'validation_probe_tool',
            description: 'Validation probe tool.',
            strict: true,
            parameters: {
              type: 'object',
              additionalProperties: false,
              properties: {
                ok: {
                  type: 'boolean',
                },
              },
              required: ['ok'],
            },
          },
        ],
      },
      VALIDATION_TIMEOUT_MS,
      { externalSignal: request.signal, lookupHost: request.lookupHost },
    );

    if (!response.ok) {
      throw new ProviderValidationHttpError(
        response.status,
        await parseErrorMessage(response, request.apiKey),
        'responses',
      );
    }

    const data = await readBoundedJson(response, MAX_VALIDATION_RESPONSE_BYTES) as {
      output?: unknown[];
    };
    const output = Array.isArray(data.output) ? data.output : [];
    const hasFunctionCall = output.some((item) => {
      const record = toRecord(item);
      return record?.type === 'function_call'
        && record.name === 'validation_probe_tool';
    });

    return hasFunctionCall
      ? createCapabilityCheck(true, 'verified', '已通过最小工具调用探测')
      : buildUnsupportedProbeCheck('工具调用', '响应里没有返回预期的函数调用');
  } catch (error) {
    return buildProbeFailureCheck('工具调用', error, request.apiKey);
  }
};

const runOfficialCapabilityProbes = async (
  adapter: AIProviderAdapter,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    baseUrl: string;
    model: string;
    apiKey: string;
    fetchImpl: typeof fetch;
    signal?: AbortSignal;
    lookupHost?: HostLookupFn;
  },
): Promise<OfficialCapabilityProbeChecks> => ({
  toolCalling: await probeToolCallingCapability(request.fetchImpl, request),
  streaming: await probeStreamingCapability(adapter, request),
  chineseStable: await probeChineseStableCapability(adapter, request),
});

const buildCapabilityChecks = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
  capabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
  officialProbeChecks?: OfficialCapabilityProbeChecks,
): AIProviderCapabilityChecks => {
  const officialResponsesSurface =
    supportsResponsesTooling(providerPreset)
    && surface === 'responses'
    && endpointTier === 'official';

  return {
    structuredOutputs: capabilities.structuredOutputs
      ? createCapabilityCheck(
        true,
        surface === 'responses' ? 'verified' : 'preset',
        endpointTier === 'official'
          ? (
            surface === 'responses'
              ? '已通过最小结构化解析探测'
              : '当前 provider 在官方渠道上使用 chat completions 主链'
          )
          : (
            surface === 'responses'
              ? '已通过最小结构化解析探测，但当前仍属于网关/兼容渠道'
              : GATEWAY_RESTRICTION_WARNING
          ),
      )
      : createCapabilityCheck(false, 'limited', '当前 provider 不具备结构化输出保证'),
    toolCalling: officialResponsesSurface && officialProbeChecks
      ? officialProbeChecks.toolCalling
      : createCapabilityCheck(
        false,
        supportsResponsesTooling(providerPreset) ? 'limited' : 'unsupported',
        supportsResponsesTooling(providerPreset)
          ? (
            endpointTier === 'official'
              ? '当前使用兼容回退链路，工具调用按受限处理'
              : GATEWAY_RESTRICTION_WARNING
          )
          : '当前 provider 在这条接入链路上不支持 Responses 工具调用探测',
      ),
    streaming: officialResponsesSurface && officialProbeChecks
      ? officialProbeChecks.streaming
      : capabilities.streaming
        ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独拉起流式响应')
        : createCapabilityCheck(
          false,
          endpointTier === 'official' ? 'unsupported' : 'limited',
          endpointTier === 'official'
            ? '当前 provider preset 不宣称支持流式输出'
            : GATEWAY_RESTRICTION_WARNING,
        ),
    multiTurn: capabilities.multiTurn
      ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力展示，不参与运行时 gate')
      : createCapabilityCheck(
        false,
        endpointTier === 'official' ? 'unsupported' : 'limited',
        endpointTier === 'official'
          ? '当前 provider preset 不宣称支持多轮上下文'
          : GATEWAY_RESTRICTION_WARNING,
      ),
    chineseStable: officialResponsesSurface && officialProbeChecks
      ? officialProbeChecks.chineseStable
      : createCapabilityCheck(
        capabilities.chineseStable,
        capabilities.chineseStable ? 'preset' : endpointTier === 'official' ? 'unsupported' : 'limited',
        capabilities.chineseStable
          ? '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性'
          : endpointTier === 'official'
            ? '当前 provider preset 不宣称支持中文稳定性'
            : GATEWAY_RESTRICTION_WARNING,
      ),
  };
};

const buildEffectiveCapabilities = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
  presetCapabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
  officialProbeChecks?: OfficialCapabilityProbeChecks,
): AIProviderCapabilities => {
  if (
    supportsResponsesTooling(providerPreset)
    && surface === 'responses'
    && endpointTier === 'official'
    && officialProbeChecks
  ) {
    return {
      structuredOutputs: true,
      toolCalling: officialProbeChecks.toolCalling.available,
      streaming: officialProbeChecks.streaming.available,
      multiTurn: presetCapabilities.multiTurn,
      chineseStable: officialProbeChecks.chineseStable.available,
    };
  }

  if (endpointTier !== 'official') {
    return {
      structuredOutputs: surface === 'responses',
      toolCalling: false,
      streaming: false,
      multiTurn: false,
      chineseStable: false,
    };
  }

  return {
    structuredOutputs: presetCapabilities.structuredOutputs,
    toolCalling: supportsResponsesTooling(providerPreset) && surface === 'responses'
      ? presetCapabilities.toolCalling
      : false,
    streaming: presetCapabilities.streaming,
    multiTurn: presetCapabilities.multiTurn,
    chineseStable: presetCapabilities.chineseStable,
  };
};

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
  providerPreset: AIConnectionValidationInput['providerPreset'],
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

  if (isProviderFallbackSurface(providerPreset, surface)) {
    warnings.push('当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。');
  }

  return Array.from(new Set(warnings));
};

const appendAzureEndpointHintIfNeeded = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
  baseUrl: string,
  warnings: string[],
): string[] => {
  if (
    providerPreset === 'azure-openai'
    && (baseUrl.includes('/deployments/') || /[?&]api-version=/i.test(baseUrl))
  ) {
    warnings.push(
      '检测到经典 Azure 部署路径或 api-version 参数；若当前资源支持新版接口，建议使用 /openai/v1 格式地址。',
    );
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
      input.providerPreset,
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
  apiKey?: string | null,
): AIConnectionValidationResult => {
  if (error instanceof ProviderRunCancelledError) {
    return buildFailureResult(input, {
      testedAt,
      latencyMs,
      secretVersion,
      error: {
        code: 'unknown',
        retryable: false,
        message: '已取消连接校验',
      },
    });
  }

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
        message: formatSafeErrorSnippet(error.message, [apiKey]),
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

  if (isByteStringHeaderError(error)) {
    return buildFailureResult(input, {
      testedAt,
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
    testedAt,
    latencyMs,
    secretVersion,
    error: {
      code: 'network',
      retryable: true,
      message: error instanceof Error && error.message.trim()
        ? formatSafeErrorSnippet(error.message, [apiKey])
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
    lookupHost?: HostLookupFn;
    signal?: AbortSignal;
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

  let validatedBaseUrl: string;
  try {
    validatedBaseUrl = validateAiProviderBaseUrl(normalizedBaseUrl);
  } catch (err) {
    return buildPreflightError(
      input,
      'bad-request',
      err instanceof Error ? err.message : 'Base URL 格式无效',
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
  const fetchImpl = deps.fetchImpl ?? fetch;
  const adapter = registry.get(preset.kind);
  const startedAt = Date.now();

  try {
    const providerResult = await adapter.validateConnection({
      providerPreset: input.providerPreset,
      baseUrl: validatedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs: VALIDATION_TIMEOUT_MS,
      signal: deps.signal,
    });

    let parseSurface = providerResult.surface;

    try {
      const parseProbe = await adapter.parseInput({
        providerPreset: input.providerPreset,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs: getParseProbeTimeoutMs(input.providerPreset),
        enableStreaming: false,
        signal: deps.signal,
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
        apiKey,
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
          input.providerPreset,
          probeFailureCapabilities,
          probeFailure.surface,
          endpointProfile.endpointTier,
        ),
        message: '结构化解析探测失败',
        warnings: appendAzureEndpointHintIfNeeded(
          input.providerPreset,
          normalizedBaseUrl,
          buildValidationWarnings(
            input.providerPreset,
            endpointProfile.endpointTier,
            probeFailure.surface,
            endpointProfile.warnings,
          ),
        ),
      };
    }

    const isFallbackSurface = isProviderFallbackSurface(
      input.providerPreset,
      parseSurface,
    );
    const officialProbeChecks =
      supportsResponsesTooling(input.providerPreset)
      && parseSurface === 'responses'
      && endpointProfile.endpointTier === 'official'
        ? await runOfficialCapabilityProbes(adapter, {
          providerPreset: input.providerPreset,
          providerKind: preset.kind,
          baseUrl: normalizedBaseUrl,
          model: normalizedModel,
          apiKey,
          fetchImpl,
          signal: deps.signal,
          lookupHost: deps.lookupHost,
        })
        : undefined;
    const capabilities = buildEffectiveCapabilities(
      input.providerPreset,
      cloneCapabilities(preset.capabilities),
      parseSurface,
      endpointProfile.endpointTier,
      officialProbeChecks,
    );
    const hasOfficialProbeGaps = officialProbeChecks
      ? Object.values(officialProbeChecks).some((check) => !check.available)
      : false;

    const readiness = isFallbackSurface || endpointProfile.endpointTier !== 'official'
      || hasOfficialProbeGaps
      ? 'yellow'
      : preset.readiness;
    const message = hasOfficialProbeGaps && endpointProfile.endpointTier === 'official'
      ? '连接成功，但当前只有部分能力通过验证'
      : providerResult.message;
    const warnings = buildValidationWarnings(
      input.providerPreset,
      endpointProfile.endpointTier,
      parseSurface,
      endpointProfile.warnings,
    );

    if (hasOfficialProbeGaps) {
      warnings.push('当前运行时只会依赖最近一次真实探测通过的能力，其余能力请按待验证或不支持处理。');
    }

    clearModelNativeToolCapabilityCache({
      providerPreset: input.providerPreset,
      model: normalizedModel,
      baseUrl: validatedBaseUrl,
    });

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
        input.providerPreset,
        capabilities,
        parseSurface,
        endpointProfile.endpointTier,
        officialProbeChecks,
      ),
      testedAt,
      latencyMs: Date.now() - startedAt,
      message,
      warnings: appendAzureEndpointHintIfNeeded(
        input.providerPreset,
        normalizedBaseUrl,
        warnings,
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
      apiKey,
    );
  }
};

const isValidValidationInput = (value: unknown): value is AIConnectionValidationInput => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as { providerPreset?: unknown; baseUrl?: unknown; model?: unknown };
  if (typeof record.providerPreset !== 'string' || !record.providerPreset.trim()) {
    return false;
  }
  if (record.baseUrl !== undefined && typeof record.baseUrl !== 'string') {
    return false;
  }
  if (record.model !== undefined && typeof record.model !== 'string') {
    return false;
  }
  return true;
};

export const setupAIProviderValidation = (): void => {
  ipcMain.removeHandler('ai:validate-connection');

  ipcMain.handle(
    'ai:validate-connection',
    async (event, input: AIConnectionValidationInput) => {
      assertMainWindowSender(event, 'ai:validate-connection');
      if (!isValidValidationInput(input)) {
        throw new Error('连接校验参数无效');
      }
      const secretStore = getAiSecretStore();
      const apiKey = secretStore.readApiKey();
      return validateAIConnection(input, {
        apiKey,
        secretVersion: secretStore.getStatus().secretVersion,
      });
    },
  );
};
