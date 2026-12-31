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
  resolveAndAssertSafeUrl,
  validateAiProviderBaseUrl,
  type HostLookupFn,
  type ResolvedHostAddress,
} from './networkSafety';
import {
  DEFAULT_REDIRECT_BLOCK_MESSAGE,
  INVALID_API_KEY_CHARS_MESSAGE,
  createLinkedAbortSignal,
  isByteStringHeaderError,
  joinEndpointPath,
  parseErrorMessage as transportParseErrorMessage,
  postJson as transportPostJson,
  readBoundedJsonBody,
  throwIfRunCancelled,
  type ReadBoundedJsonBodyOptions,
} from './providers/httpTransport';

const MAX_VALIDATION_RESPONSE_BYTES = 2 * 1024 * 1024;

const { ipcMain } = electron;

const VALIDATION_TIMEOUT_MS = 10_000;
const CHAT_PRIMARY_PARSE_PROBE_TIMEOUT_MS = 15_000;
const VALIDATION_STREAM_PROBE_DEADLINE_MS = 12_000;
const VALIDATION_TOTAL_BUDGET_MS = 35_000;
const GATEWAY_RESTRICTION_WARNING =
  '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。';
const AZURE_CLASSIC_FALLBACK_STATUS_CODES = new Set([400, 403, 404, 405, 422, 500, 501, 502, 503]);

type ProbedOfficialCapabilityKey =
  | 'toolCalling'
  | 'streaming'
  | 'chineseStable';

type OfficialCapabilityProbeChecks = Record<
  ProbedOfficialCapabilityKey,
  AIProviderCapabilityCheck
>;

const isAzureClassicDeploymentUrl = (baseUrl: string): boolean => {
  try {
    const parsed = new URL(baseUrl);
    return /\/deployments\/[^/]+/i.test(parsed.pathname);
  } catch {
    return /\/deployments\/[^/]+/i.test(baseUrl);
  }
};

const remainingBudgetMs = (deadlineAt: number, capMs: number): number =>
  Math.max(1, Math.min(capMs, deadlineAt - Date.now()));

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
  options?: ReadBoundedJsonBodyOptions,
): Promise<string> => transportParseErrorMessage(response, apiKey, options);

const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  surface: AIConnectionValidationResult['surface'],
  options?: { externalSignal?: AbortSignal; signalOverride?: AbortSignal; lookupHost?: HostLookupFn },
): Promise<Response> => {
  const linked = options?.signalOverride
    ? { signal: options.signalOverride, dispose: () => {} }
    : createLinkedAbortSignal(
        createAbortSignal(timeoutMs),
        options?.externalSignal,
      );
  try {
    return await transportPostJson(
      fetchImpl,
      url,
      headers,
      body,
      timeoutMs,
      surface,
      linked.signal,
      options?.externalSignal,
      DEFAULT_REDIRECT_BLOCK_MESSAGE,
      {
        lookupHost: options?.lookupHost,
        maxRetries: 1,
      },
    );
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

  return VALIDATION_STREAM_PROBE_DEADLINE_MS;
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

const isExternalCancellation = (
  error: unknown,
  externalSignal?: AbortSignal,
  budgetSignal?: AbortSignal,
): boolean =>
  Boolean(
    externalSignal?.aborted
    || (error instanceof ProviderRunCancelledError && !budgetSignal?.aborted),
  );

const probeStreamingCapability = async (
  adapter: AIProviderAdapter,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
    externalSignal?: AbortSignal;
    budgetSignal?: AbortSignal;
    deadlineAt: number;
  },
): Promise<AIProviderCapabilityCheck> => {
  try {
    throwIfRunCancelled(request.externalSignal);
    if (request.budgetSignal?.aborted) {
      throw new Error('timeout');
    }
    const budgetMs = remainingBudgetMs(request.deadlineAt, VALIDATION_STREAM_PROBE_DEADLINE_MS);
    const parseReq = {
      providerPreset: request.providerPreset,
      baseUrl: request.baseUrl,
      model: request.model,
      apiKey: request.apiKey,
      signal: request.signal,
      timeoutMs: Math.min(VALIDATION_TIMEOUT_MS, budgetMs),
      totalDeadlineTimeoutMs: budgetMs,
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
    };
    const result = await adapter.parseInput(parseReq);
    const rawResult = toRecord(result.rawResult);

    return rawResult?.mode === 'streaming-ok' && Object.keys(rawResult).length === 1
      ? createCapabilityCheck(true, 'verified', '已通过最小流式响应探测')
      : buildUnsupportedProbeCheck('流式输出', '返回内容不符合预期');
  } catch (error) {
    if (isExternalCancellation(error, request.externalSignal, request.budgetSignal)) {
      throw new ProviderRunCancelledError();
    }
    const normalizedErr =
      error instanceof ProviderRunCancelledError && request.budgetSignal?.aborted
        ? new Error('timeout')
        : error;
    return buildProbeFailureCheck('流式输出', normalizedErr, request.apiKey);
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
    externalSignal?: AbortSignal;
    budgetSignal?: AbortSignal;
    deadlineAt: number;
  },
): Promise<AIProviderCapabilityCheck> => {
  try {
    throwIfRunCancelled(request.externalSignal);
    if (request.budgetSignal?.aborted) {
      throw new Error('timeout');
    }
    const budgetMs = remainingBudgetMs(request.deadlineAt, VALIDATION_STREAM_PROBE_DEADLINE_MS);
    const result = await adapter.parseInput({
      providerPreset: request.providerPreset,
      baseUrl: request.baseUrl,
      model: request.model,
      apiKey: request.apiKey,
      signal: request.signal,
      timeoutMs: Math.min(VALIDATION_TIMEOUT_MS, budgetMs),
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
    if (isExternalCancellation(error, request.externalSignal, request.budgetSignal)) {
      throw new ProviderRunCancelledError();
    }
    const normalizedErr =
      error instanceof ProviderRunCancelledError && request.budgetSignal?.aborted
        ? new Error('timeout')
        : error;
    return buildProbeFailureCheck('中文稳定性', normalizedErr, request.apiKey);
  }
};

const probeResponsesToolCalling = async (
  fetchImpl: typeof fetch,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
    externalSignal?: AbortSignal;
    lookupHost?: HostLookupFn;
    deadlineAt: number;
  },
  maxOutputTokens: number,
  signalOverride?: AbortSignal,
): Promise<Response> =>
  postJson(
    fetchImpl,
    joinEndpointPath(request.baseUrl, '/responses'),
    buildAuthHeaders(request.providerKind, request.apiKey),
    {
      model: request.model,
      input: 'Call the validation_probe_tool function with {"ok":true}.',
      max_output_tokens: maxOutputTokens,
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
    remainingBudgetMs(request.deadlineAt, VALIDATION_TIMEOUT_MS),
    'responses',
    {
      externalSignal: request.externalSignal,
      signalOverride,
      lookupHost: request.lookupHost,
    },
  );

const probeChatCompletionsToolCalling = async (
  fetchImpl: typeof fetch,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
    externalSignal?: AbortSignal;
    lookupHost?: HostLookupFn;
    deadlineAt: number;
  },
  maxTokens: number,
  forbidRequiredToolChoice: boolean,
  signalOverride?: AbortSignal,
): Promise<Response> =>
  postJson(
    fetchImpl,
    joinEndpointPath(request.baseUrl, '/chat/completions'),
    buildAuthHeaders(request.providerKind, request.apiKey),
    {
      model: request.model,
      messages: [
        {
          role: 'user',
          content: 'Call the validation_probe_tool function with {"ok":true}.',
        },
      ],
      max_tokens: maxTokens,
      tool_choice: forbidRequiredToolChoice
        ? 'auto'
        : {
            type: 'function',
            function: { name: 'validation_probe_tool' },
          },
      tools: [
        {
          type: 'function',
          function: {
            name: 'validation_probe_tool',
            description: 'Validation probe tool.',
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
        },
      ],
    },
    remainingBudgetMs(request.deadlineAt, VALIDATION_TIMEOUT_MS),
    'chat-completions',
    {
      externalSignal: request.externalSignal,
      signalOverride,
      lookupHost: request.lookupHost,
    },
  );

const readToolProbeMatchedOnSurface = async (
  response: Response,
  surface: AIConnectionValidationResult['surface'],
  bodyOptions?: ReadBoundedJsonBodyOptions,
): Promise<boolean> => {
  if (surface === 'responses') {
    const data = await readBoundedJsonBody(response, MAX_VALIDATION_RESPONSE_BYTES, bodyOptions) as {
      output?: unknown[];
    };
    const output = Array.isArray(data.output) ? data.output : [];
    return output.some((item) => {
      const record = toRecord(item);
      return record?.type === 'function_call'
        && record.name === 'validation_probe_tool';
    });
  }

  const data = await readBoundedJsonBody(response, MAX_VALIDATION_RESPONSE_BYTES, bodyOptions) as {
    choices?: Array<{
      message?: {
        tool_calls?: Array<{
          type?: unknown;
          function?: { name?: unknown };
        }>;
      };
    }>;
  };
  const choices = Array.isArray(data.choices) ? data.choices : [];
  return choices.some((choice) => {
    const toolCalls = Array.isArray(choice?.message?.tool_calls)
      ? choice.message.tool_calls
      : [];
    return toolCalls.some((call) => call?.function?.name === 'validation_probe_tool');
  });
};

const probeToolCallingCapability = async (
  fetchImpl: typeof fetch,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    surface: AIConnectionValidationResult['surface'];
    baseUrl: string;
    model: string;
    apiKey: string;
    signal?: AbortSignal;
    externalSignal?: AbortSignal;
    budgetSignal?: AbortSignal;
    lookupHost?: HostLookupFn;
    deadlineAt: number;
  },
): Promise<AIProviderCapabilityCheck> => {
  const probeTimeoutMs = remainingBudgetMs(request.deadlineAt, VALIDATION_TIMEOUT_MS);
  const linked = createLinkedAbortSignal(
    createAbortSignal(probeTimeoutMs),
    request.signal,
  );
  try {
    throwIfRunCancelled(request.externalSignal);
    if (request.budgetSignal?.aborted) {
      throw new Error('timeout');
    }
    const profile = resolveAgentModelToolProfile(
      request.providerPreset,
      request.model,
      request.baseUrl,
    );
    const maxTokens = profile.supportsReasoningEffort ? 512 : 64;
    const preferChatFirst =
      request.surface === 'chat-completions'
      || (request.providerKind === 'azure-openai' && isAzureClassicDeploymentUrl(request.baseUrl));

    const targetSurface: AIConnectionValidationResult['surface'] = preferChatFirst
      ? 'chat-completions'
      : 'responses';
    let response = targetSurface === 'responses'
      ? await probeResponsesToolCalling(fetchImpl, request, maxTokens, linked.signal)
      : await probeChatCompletionsToolCalling(
          fetchImpl,
          request,
          maxTokens,
          Boolean(profile.forbidToolChoiceRequiredWhenThinking),
          linked.signal,
        );
    let actualSurface = targetSurface;

    // Azure 经典部署或尚未启用 Responses API 的资源在工具探测时回退 /chat/completions。
    if (
      !response.ok
      && targetSurface === 'responses'
      && request.providerKind === 'azure-openai'
      && AZURE_CLASSIC_FALLBACK_STATUS_CODES.has(response.status)
    ) {
      void response.body?.cancel?.().catch(() => undefined);
      response = await probeChatCompletionsToolCalling(
        fetchImpl,
        request,
        maxTokens,
        Boolean(profile.forbidToolChoiceRequiredWhenThinking),
        linked.signal,
      );
      actualSurface = 'chat-completions';
    }

    const bodyOptions: ReadBoundedJsonBodyOptions = {
      signal: linked.signal,
      externalSignal: request.externalSignal,
    };

    if (!response.ok) {
      const errorMessage = await parseErrorMessage(response, request.apiKey, bodyOptions);
      throwIfRunCancelled(request.externalSignal);
      if (linked.signal?.aborted) {
        throw new Error('timeout');
      }
      throw new ProviderValidationHttpError(
        response.status,
        errorMessage,
        actualSurface,
      );
    }

    const hasFunctionCall = await readToolProbeMatchedOnSurface(response, actualSurface, bodyOptions);
    return hasFunctionCall
      ? createCapabilityCheck(true, 'verified', '已通过最小工具调用探测')
      : buildUnsupportedProbeCheck('工具调用', '响应里没有返回预期的函数调用');
  } catch (error) {
    if (isExternalCancellation(error, request.externalSignal, request.budgetSignal)) {
      throw new ProviderRunCancelledError();
    }
    const normalizedErr =
      error instanceof ProviderRunCancelledError && request.budgetSignal?.aborted
        ? new Error('timeout')
        : error;
    return buildProbeFailureCheck('工具调用', normalizedErr, request.apiKey);
  } finally {
    linked.dispose();
  }
};

const runOfficialCapabilityProbes = async (
  adapter: AIProviderAdapter,
  request: {
    providerPreset: AIConnectionValidationInput['providerPreset'];
    providerKind: AIConnectionValidationResult['providerKind'];
    surface: AIConnectionValidationResult['surface'];
    baseUrl: string;
    model: string;
    apiKey: string;
    fetchImpl: typeof fetch;
    signal?: AbortSignal;
    externalSignal?: AbortSignal;
    budgetSignal?: AbortSignal;
    lookupHost?: HostLookupFn;
    deadlineAt: number;
  },
): Promise<OfficialCapabilityProbeChecks> => {
  throwIfRunCancelled(request.externalSignal);
  const toolCalling = await probeToolCallingCapability(request.fetchImpl, request);
  throwIfRunCancelled(request.externalSignal);
  const streaming = await probeStreamingCapability(adapter, request);
  throwIfRunCancelled(request.externalSignal);
  const chineseStable = await probeChineseStableCapability(adapter, request);
  return {
    toolCalling,
    streaming,
    chineseStable,
  };
};

const buildCapabilityChecks = (
  providerPreset: AIConnectionValidationInput['providerPreset'],
  capabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
  officialProbeChecks?: OfficialCapabilityProbeChecks,
  structuredOutputsCheckOverride?: AIProviderCapabilityCheck,
): AIProviderCapabilityChecks => {
  const isOfficial = endpointTier === 'official';

  return {
    structuredOutputs: structuredOutputsCheckOverride
      ?? (capabilities.structuredOutputs
        ? createCapabilityCheck(
          true,
          'verified',
          isOfficial
            ? '已通过最小结构化解析探测'
            : '已通过最小结构化解析探测，但当前仍属于网关/兼容渠道',
        )
        : createCapabilityCheck(
          false,
          isOfficial ? 'unsupported' : 'limited',
          isOfficial
            ? '结构化解析探测未通过，请确认模型是否支持 JSON 输出'
            : GATEWAY_RESTRICTION_WARNING,
        )),
    toolCalling: isOfficial && officialProbeChecks
      ? officialProbeChecks.toolCalling
      : createCapabilityCheck(
        capabilities.toolCalling,
        supportsResponsesTooling(providerPreset)
          ? (isOfficial ? 'preset' : 'limited')
          : (isOfficial ? (capabilities.toolCalling ? 'preset' : 'unsupported') : 'limited'),
        isOfficial
          ? (
            surface === 'responses' || !supportsResponsesTooling(providerPreset)
              ? '当前按服务商默认能力处理，尚未完成工具调用探测'
              : '当前使用兼容回退链路，工具调用按受限处理'
          )
          : GATEWAY_RESTRICTION_WARNING,
      ),
    streaming: isOfficial && officialProbeChecks
      ? officialProbeChecks.streaming
      : capabilities.streaming
        ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力处理，连接测试未单独拉起流式响应')
        : createCapabilityCheck(
          false,
          isOfficial ? 'unsupported' : 'limited',
          isOfficial
            ? '当前 provider preset 不宣称支持流式输出'
            : GATEWAY_RESTRICTION_WARNING,
        ),
    multiTurn: capabilities.multiTurn
      ? createCapabilityCheck(true, 'preset', '当前按 provider preset 能力展示，不参与运行时 gate')
      : createCapabilityCheck(
        false,
        isOfficial ? 'unsupported' : 'limited',
        isOfficial
          ? '当前 provider preset 不宣称支持多轮上下文'
          : GATEWAY_RESTRICTION_WARNING,
      ),
    chineseStable: isOfficial && officialProbeChecks
      ? officialProbeChecks.chineseStable
      : createCapabilityCheck(
        capabilities.chineseStable,
        capabilities.chineseStable ? 'preset' : isOfficial ? 'unsupported' : 'limited',
        capabilities.chineseStable
          ? '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性'
          : isOfficial
            ? '当前 provider preset 不宣称支持中文稳定性'
            : GATEWAY_RESTRICTION_WARNING,
      ),
  };
};

const buildEffectiveCapabilities = (
  _providerPreset: AIConnectionValidationInput['providerPreset'],
  presetCapabilities: AIProviderCapabilities,
  surface: AIConnectionValidationResult['surface'],
  endpointTier: NonNullable<AIConnectionValidationResult['endpointTier']>,
  structuredOutputsPassed: boolean,
  officialProbeChecks?: OfficialCapabilityProbeChecks,
): AIProviderCapabilities => {
  if (endpointTier === 'official' && officialProbeChecks) {
    return {
      structuredOutputs: structuredOutputsPassed,
      toolCalling: officialProbeChecks.toolCalling.available,
      streaming: officialProbeChecks.streaming.available,
      multiTurn: presetCapabilities.multiTurn,
      chineseStable: officialProbeChecks.chineseStable.available,
    };
  }

  if (endpointTier !== 'official') {
    return {
      structuredOutputs: structuredOutputsPassed && surface === 'responses',
      toolCalling: false,
      streaming: false,
      multiTurn: false,
      chineseStable: false,
    };
  }

  return {
    structuredOutputs: structuredOutputsPassed && presetCapabilities.structuredOutputs,
    toolCalling: presetCapabilities.toolCalling,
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
  const defaultSurface = overrides.surface ?? getProviderPrimarySurface(input.providerPreset);

  return {
    ok: false,
    providerPreset: input.providerPreset,
    providerKind: preset?.kind ?? 'openai-compatible',
    endpointTier: overrides.endpointTier ?? endpointProfile.endpointTier,
    normalizedBaseUrl: normalizeBaseUrl(input.baseUrl),
    normalizedModel: normalizeOptionalString(input.model),
    secretVersion: normalizeSecretVersion(overrides.secretVersion),
    surface: defaultSurface,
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
      defaultSurface,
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
        retryable: code === 'rate-limit' || code === 'timeout' || (code === 'server-error' && error.statusCode !== 501),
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
  const deadlineAt = startedAt + VALIDATION_TOTAL_BUDGET_MS;
  const budgetSignal = createAbortSignal(VALIDATION_TOTAL_BUDGET_MS);
  const linkedBudget = createLinkedAbortSignal(budgetSignal, deps.signal);

  try {
    if (deps.signal?.aborted) {
      throw new ProviderRunCancelledError();
    }
    const providerResult = await adapter.validateConnection({
      providerPreset: input.providerPreset,
      baseUrl: validatedBaseUrl,
      model: normalizedModel,
      apiKey,
      timeoutMs: remainingBudgetMs(deadlineAt, VALIDATION_TIMEOUT_MS),
      signal: linkedBudget.signal,
    });

    let parseSurface = providerResult.surface;
    let structuredOutputsPassed = false;
    let structuredOutputsCheckOverride: AIProviderCapabilityCheck;

    try {
      const parseCapMs = getParseProbeTimeoutMs(input.providerPreset);
      const parseBudgetMs = remainingBudgetMs(deadlineAt, parseCapMs);
      const parseProbe = await adapter.parseInput({
        providerPreset: input.providerPreset,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        timeoutMs: parseBudgetMs,
        totalDeadlineTimeoutMs: parseBudgetMs,
        enableStreaming: false,
        signal: linkedBudget.signal,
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
      } as Parameters<AIProviderAdapter['parseInput']>[0]);

      parseSurface = parseProbe.surface;
      const rawParseRecord = toRecord(parseProbe.rawResult);
      if (rawParseRecord && rawParseRecord.ok === true && Object.keys(rawParseRecord).length === 1) {
        structuredOutputsPassed = true;
        structuredOutputsCheckOverride = createCapabilityCheck(
          true,
          'verified',
          endpointProfile.endpointTier === 'official'
            ? '已通过最小结构化解析探测'
            : '已通过最小结构化解析探测，但当前仍属于网关/兼容渠道',
        );
      } else if (typeof parseProbe.rawResult === 'string') {
        structuredOutputsPassed = false;
        structuredOutputsCheckOverride = buildUnverifiedProbeCheck(
          '结构化输出',
          '返回内容不是纯 JSON 对象（可能夹带多余说明文本）',
        );
      } else {
        structuredOutputsPassed = false;
        structuredOutputsCheckOverride = buildUnsupportedProbeCheck(
          '结构化输出',
          '返回结果未严格匹配 {"ok":true}',
        );
      }
    } catch (error) {
      if (isExternalCancellation(error, deps.signal, budgetSignal)) {
        throw new ProviderRunCancelledError();
      }
      const normalizedErr =
        error instanceof ProviderRunCancelledError && budgetSignal?.aborted
          ? new Error('timeout')
          : error;
      const probeFailure = normalizeThrownError(
        normalizedErr,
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
    const shouldRunOfficialProbes =
      endpointProfile.endpointTier === 'official'
      && (parseSurface === 'responses' || parseSurface === 'chat-completions')
      && !isFallbackSurface
      && Date.now() < deadlineAt;
    const officialProbeChecks = shouldRunOfficialProbes
      ? await runOfficialCapabilityProbes(adapter, {
        providerPreset: input.providerPreset,
        providerKind: preset.kind,
        surface: parseSurface,
        baseUrl: normalizedBaseUrl,
        model: normalizedModel,
        apiKey,
        fetchImpl,
        signal: linkedBudget.signal,
        externalSignal: deps.signal,
        budgetSignal,
        lookupHost: deps.lookupHost,
        deadlineAt,
      })
      : undefined;
    const capabilities = buildEffectiveCapabilities(
      input.providerPreset,
      cloneCapabilities(preset.capabilities),
      parseSurface,
      endpointProfile.endpointTier,
      structuredOutputsPassed,
      officialProbeChecks,
    );
    const hasOfficialProbeGaps =
      !structuredOutputsPassed
      || Boolean(
        officialProbeChecks
        && Object.values(officialProbeChecks).some((check) => !check.available),
      );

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
      warnings.push('本次探测有部分能力未通过验证，对话时将按默认兼容策略和实际报错结果自动切换或降级处理。');
    }

    const shouldClearToolCache = officialProbeChecks
      ? officialProbeChecks.toolCalling.available
      : capabilities.toolCalling;
    if (shouldClearToolCache) {
      clearModelNativeToolCapabilityCache({
        providerPreset: input.providerPreset,
        model: normalizedModel,
        baseUrl: validatedBaseUrl,
      });
    }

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
        structuredOutputsCheckOverride,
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
    if (deps.signal?.aborted) {
      return normalizeThrownError(
        new ProviderRunCancelledError(),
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
    const normalizedErr =
      error instanceof ProviderRunCancelledError && budgetSignal?.aborted
        ? new Error('timeout')
        : error;
    return normalizeThrownError(
      normalizedErr,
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
  } finally {
    linkedBudget.dispose();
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

const activeValidationControllers = new Map<number, AbortController>();

export const setupAIProviderValidation = (): void => {
  ipcMain.removeHandler('ai:validate-connection');

  ipcMain.handle(
    'ai:validate-connection',
    async (event, input: AIConnectionValidationInput) => {
      assertMainWindowSender(event, 'ai:validate-connection');
      if (!isValidValidationInput(input)) {
        return buildPreflightError(
          { providerPreset: 'openai' },
          'bad-request',
          '连接校验参数无效',
          new Date().toISOString(),
          0,
        );
      }
      const senderId = event.sender?.id ?? 0;
      activeValidationControllers.get(senderId)?.abort();
      const controller = new AbortController();
      activeValidationControllers.set(senderId, controller);
      try {
        const secretStore = getAiSecretStore();
        const apiKey = secretStore.readApiKey(input.providerPreset);
        return await validateAIConnection(input, {
          apiKey,
          secretVersion: secretStore.getStatus(input.providerPreset).secretVersion,
          signal: controller.signal,
        });
      } finally {
        if (activeValidationControllers.get(senderId) === controller) {
          activeValidationControllers.delete(senderId);
        }
      }
    },
  );
};
