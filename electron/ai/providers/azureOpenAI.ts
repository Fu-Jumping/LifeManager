import type { AIModelOption, AIProviderKind } from '../../../src/shared/ai/providerTypes';
import { isExplicitAIReasoningEffort } from '../../../src/shared/ai/modelRuntimeSettings';
import {
  markModelNativeToolUnsupported,
  resolveAgentModelToolProfile,
} from '../../../src/shared/ai/agentModelCapabilities';
import { formatSafeErrorSnippet } from '../networkSafety';
import type { AgentStepRequest, AgentStepSuccess } from '../agentToolTypes';
import type {
  AIProviderAdapter,
  ProviderChatRequest,
  ProviderChatSuccess,
  ProviderListModelsRequest,
  ProviderParseRequest,
  ProviderParseSuccess,
  ProviderValidationRequest,
  ProviderValidationSuccess,
} from '../providerRegistry';
import {
  ProviderRunCancelledError,
  ProviderValidationHttpError,
} from '../providerRegistry';
import {
  getJson,
  joinEndpointPath,
  normalizeModelOptions,
  parseErrorMessage,
  postJson,
  postJsonWithStreamSupport,
  readAgentStepNonStreamingBody,
  readAgentStepStreamingBody,
  readAndParseStreamingBody,
  readBoundedBody,
  readBoundedJsonBody,
  throwIfRunCancelled,
  type StreamTimeoutOptions,
} from './httpTransport';
import {
  extractResponsesPlainTextWithMeta,
  parseResponsesStructuredBodyWithMeta,
  type PlainTextWithReasoning,
  type ProviderChatRequestWithStream,
  type ProviderParseRequestWithStream,
  type StructuredBodyWithReasoning,
} from './structuredOutput';
import {
  buildResponsesAgentBody,
  finalizeAgentStepResult,
  isModelInherentThinkingMode,
  isNativeToolUnsupportedHttpError,
  prepareAgentStepContext,
  resolveDefaultAgentStepMaxTokens,
  resolveProviderReasoningExtras,
} from './openaiCompatible';

const AZURE_REDIRECT_BLOCK_MESSAGE =
  'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。';

const sanitizeAzureHttpError = (error: unknown, apiKey: string): unknown => {
  if (error instanceof ProviderValidationHttpError) {
    const sanitized = new ProviderValidationHttpError(
      error.statusCode,
      formatSafeErrorSnippet(error.message, [apiKey]),
      error.surface,
    );
    const reasoning = (error as { reasoning?: unknown }).reasoning;
    if (typeof reasoning === 'string' && reasoning.trim()) {
      (sanitized as { reasoning?: string }).reasoning = reasoning;
    }
    return sanitized;
  }
  return error;
};

export const createAzureOpenAIProvider = (deps: {
  fetchImpl?: typeof fetch;
  /** 流式拆分超时可注入（测试用短时长验证语义），缺省 40s 首包 / 45s 间隔。 */
  streamTimeouts?: StreamTimeoutOptions;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const streamTimeoutOptions: StreamTimeoutOptions = deps.streamTimeouts ?? {};

  const buildAuthHeaders = (apiKey: string): Record<string, string> => ({
    'api-key': apiKey,
  });

  return {
    kind: 'azure-openai' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ): Promise<AIModelOption[]> => {
      const response = await getJson(
        fetchImpl,
        joinEndpointPath(request.baseUrl, '/models'),
        buildAuthHeaders(request.apiKey),
        request.timeoutMs,
        'responses',
        AZURE_REDIRECT_BLOCK_MESSAGE,
        { externalSignal: request.signal },
      );

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response, request.apiKey),
          'responses',
        );
      }

      const payload = await readBoundedJsonBody(response);
      return normalizeModelOptions(payload);
    },
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      const response = await postJson(
        fetchImpl,
        joinEndpointPath(request.baseUrl, '/responses'),
        buildAuthHeaders(request.apiKey),
        {
          model: request.model,
          input: 'ping',
          max_output_tokens: 1,
        },
        request.timeoutMs,
        'responses',
        request.signal,
        request.signal,
        AZURE_REDIRECT_BLOCK_MESSAGE,
      );

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response, request.apiKey),
          'responses',
        );
      }

      return {
        surface: 'responses',
        message: '连接成功',
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      const { onDelta } = request as ProviderParseRequestWithStream;
      const profile = resolveAgentModelToolProfile(
        'azure-openai',
        request.model,
        request.baseUrl,
      );
      const isThinkingActive = isExplicitAIReasoningEffort(request.reasoningEffort)
        || isModelInherentThinkingMode('azure-openai', request.model, profile);
      const { responsesExtras } = resolveProviderReasoningExtras(
        'azure-openai',
        request.model,
        request.reasoningEffort,
        profile,
        isThinkingActive,
      );
      const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
        fetchImpl,
        joinEndpointPath(request.baseUrl, '/responses'),
        buildAuthHeaders(request.apiKey),
        {
          model: request.model,
          input: [
            {
              role: 'system',
              content: [{ type: 'input_text', text: request.systemPrompt }],
            },
            {
              role: 'user',
              content: [{ type: 'input_text', text: request.userPrompt }],
            },
          ],
          max_output_tokens: request.maxTokens ?? (isThinkingActive ? 4096 : 900),
          ...(request.enableStreaming ? { stream: true } : {}),
          ...responsesExtras,
          text: {
            format: {
              type: 'json_schema',
              name: request.schemaName,
              schema: request.schema,
              strict: true,
            },
          },
        },
        request,
        'responses',
        streamTimeoutOptions,
        AZURE_REDIRECT_BLOCK_MESSAGE,
      );

      let structured: StructuredBodyWithReasoning;
      try {
        throwIfRunCancelled(request.signal);
        if (!response.ok) {
          throw new ProviderValidationHttpError(
            response.status,
            await parseErrorMessage(response, request.apiKey),
            'responses',
          );
        }

        if (timeout) {
          structured = await readAndParseStreamingBody(
            response,
            'responses',
            timeout,
            onDelta,
            'structured',
            request.signal,
            { apiKey: request.apiKey, totalDeadlineSignal },
          );
        } else {
          structured = parseResponsesStructuredBodyWithMeta(
            await readBoundedBody(response, request.signal),
          );
        }
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        throw sanitizeAzureHttpError(error, request.apiKey);
      } finally {
        disposeSignal();
        timeout?.dispose();
      }

      return {
        surface: 'responses',
        message: '解析完成',
        ...(structured.reasoning ? { reasoning: structured.reasoning } : {}),
        rawResult: structured.value,
      };
    },
    runChat: async (
      request: ProviderChatRequest,
    ): Promise<ProviderChatSuccess> => {
      const { onDelta } = request as ProviderChatRequestWithStream;
      const profile = resolveAgentModelToolProfile(
        'azure-openai',
        request.model,
        request.baseUrl,
      );
      const isThinkingActive = isExplicitAIReasoningEffort(request.reasoningEffort)
        || isModelInherentThinkingMode('azure-openai', request.model, profile);
      const { responsesExtras } = resolveProviderReasoningExtras(
        'azure-openai',
        request.model,
        request.reasoningEffort,
        profile,
        isThinkingActive,
      );
      const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
        fetchImpl,
        joinEndpointPath(request.baseUrl, '/responses'),
        buildAuthHeaders(request.apiKey),
        {
          model: request.model,
          input: [
            {
              role: 'system',
              content: [{ type: 'input_text', text: request.systemPrompt }],
            },
            ...request.messages.map((message) => ({
              role: message.role,
              content: [{
                type: message.role === 'assistant' ? 'output_text' : 'input_text',
                text: message.content,
              }],
            })),
          ],
          max_output_tokens: request.maxTokens
            ?? resolveDefaultAgentStepMaxTokens(
              'azure-openai',
              request.model,
              isThinkingActive,
            ),
          ...(request.enableStreaming ? { stream: true } : {}),
          ...responsesExtras,
        },
        request,
        'responses',
        streamTimeoutOptions,
        AZURE_REDIRECT_BLOCK_MESSAGE,
      );

      let chatMeta: PlainTextWithReasoning;
      try {
        throwIfRunCancelled(request.signal);
        if (!response.ok) {
          throw new ProviderValidationHttpError(
            response.status,
            await parseErrorMessage(response, request.apiKey),
            'responses',
          );
        }

        if (timeout) {
          chatMeta = await readAndParseStreamingBody(
            response,
            'responses',
            timeout,
            onDelta,
            'plain-text',
            request.signal,
            { apiKey: request.apiKey, totalDeadlineSignal },
          );
        } else {
          chatMeta = extractResponsesPlainTextWithMeta(
            await readBoundedBody(response, request.signal),
          );
        }
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        throw sanitizeAzureHttpError(error, request.apiKey);
      } finally {
        disposeSignal();
        timeout?.dispose();
      }

      return {
        surface: 'responses',
        message: '对话完成',
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
    runAgentStep: async (
      request: AgentStepRequest,
    ): Promise<AgentStepSuccess> => {
      throwIfRunCancelled(request.signal);
      const ctx = prepareAgentStepContext(request);

      const runSingleAttempt = async (useXmlFallback: boolean): Promise<AgentStepSuccess> => {
        const body = buildResponsesAgentBody(request, ctx, useXmlFallback);
        const effectiveStreamTimeouts =
          typeof request.totalDeadlineTimeoutMs === 'number'
          && Number.isFinite(request.totalDeadlineTimeoutMs)
          && request.totalDeadlineTimeoutMs > 0
            ? { ...streamTimeoutOptions, totalDeadlineTimeoutMs: request.totalDeadlineTimeoutMs }
            : streamTimeoutOptions;

        const { response, timeout, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
          fetchImpl,
          joinEndpointPath(request.baseUrl, '/responses'),
          buildAuthHeaders(request.apiKey),
          body,
          request,
          'responses',
          effectiveStreamTimeouts,
          AZURE_REDIRECT_BLOCK_MESSAGE,
        );

        try {
          throwIfRunCancelled(request.signal);
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response, request.apiKey),
              'responses',
            );
          }

          const parsed = timeout
            ? await readAgentStepStreamingBody(
                response,
                'responses',
                timeout,
                request.onDelta,
                useXmlFallback,
                request.signal,
                { apiKey: request.apiKey, totalDeadlineSignal },
              )
            : await readAgentStepNonStreamingBody(
                response,
                'responses',
                request.signal,
                request.apiKey,
              );

          return finalizeAgentStepResult(parsed, 'responses', request, ctx, useXmlFallback);
        } catch (error) {
          if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          throw sanitizeAzureHttpError(error, request.apiKey);
        } finally {
          disposeSignal();
          timeout?.dispose();
        }
      };

      const startWithXml = ctx.hasTools && ctx.profile.nativeToolsMode === 'xml-fallback';
      if (startWithXml) {
        return runSingleAttempt(true);
      }

      try {
        return await runSingleAttempt(false);
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }

        if (!isNativeToolUnsupportedHttpError(error, ctx.hasTools)) {
          throw error;
        }

        markModelNativeToolUnsupported(request.providerPreset, request.model, request.baseUrl);
        return runSingleAttempt(true);
      }
    },
  };
};
