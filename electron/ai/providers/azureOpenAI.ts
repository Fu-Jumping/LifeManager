import type {
  AIModelOption,
  AIProviderKind,
  AIValidationSurface,
} from '../../../src/shared/ai/providerTypes';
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
  createAbortSignal,
  createLinkedAbortSignal,
  getJson,
  joinEndpointPath,
  normalizeModelOptions,
  parseErrorMessage,
  postJson,
  postJsonWithStreamSupport,
  readAgentStepNonStreamingBody,
  readAgentStepStreamingBody,
  readAndParseStreamingBody,
  readBoundedJsonBody,
  runWithSurfaceFallback,
  throwIfRunCancelled,
  type StreamTimeoutOptions,
} from './httpTransport';
import {
  type AgentStepParsedResult,
  type PlainTextWithReasoning,
  type ProviderChatRequestWithStream,
  type ProviderParseRequestWithStream,
  type StructuredBodyWithReasoning,
} from './structuredOutput';
import {
  buildChatAgentBody,
  buildChatBodyForSurface,
  buildParseBody,
  buildResponsesAgentBody,
  buildValidationBody,
  extractChatSurfaceMeta,
  finalizeAgentStepResult,
  getSurfacePath,
  isModelInherentThinkingMode,
  isNativeToolUnsupportedHttpError,
  parseStructuredResult,
  prepareAgentStepContext,
  resolveDefaultAgentStepMaxTokens,
  resolveProviderReasoningExtras,
} from './openaiCompatible';

const AZURE_REDIRECT_BLOCK_MESSAGE =
  'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。';

const isAzureClassicDeploymentUrl = (baseUrl: string): boolean => {
  try {
    const parsed = new URL(baseUrl);
    return /\/deployments\/[^/]+/i.test(parsed.pathname);
  } catch {
    return /\/deployments\/[^/]+/i.test(baseUrl);
  }
};

const getAzureSurfaceMessage = (
  surface: AIValidationSurface,
  action: 'validate' | 'parse' | 'chat',
): string => {
  const base = action === 'validate' ? '连接成功' : action === 'parse' ? '解析完成' : '对话完成';
  return surface === 'responses' ? base : `${base}，但当前 endpoint 使用兼容回退链路`;
};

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
      if (isAzureClassicDeploymentUrl(request.baseUrl)) {
        throw new ProviderValidationHttpError(
          400,
          '当前 Azure 地址指向单个部署路径（/deployments/...），无法自动拉取模型列表，请手动填写部署名称。',
          'chat-completions',
        );
      }

      const linked = createLinkedAbortSignal(
        createAbortSignal(request.timeoutMs),
        request.signal,
      );
      try {
        const response = await getJson(
          fetchImpl,
          joinEndpointPath(request.baseUrl, '/models'),
          buildAuthHeaders(request.apiKey),
          request.timeoutMs,
          'responses',
          AZURE_REDIRECT_BLOCK_MESSAGE,
          { externalSignal: request.signal, signalOverride: linked.signal },
        );

        if (!response.ok) {
          const errorMessage = await parseErrorMessage(response, request.apiKey, {
            signal: linked.signal,
            externalSignal: request.signal,
          });
          throwIfRunCancelled(request.signal);
          if (linked.signal?.aborted) {
            throw new Error('timeout');
          }
          throw new ProviderValidationHttpError(
            response.status,
            errorMessage,
            'responses',
          );
        }

        const parsed = await readBoundedJsonBody(response, undefined, {
          signal: linked.signal,
          externalSignal: request.signal,
        });
        return normalizeModelOptions(parsed);
      } finally {
        linked.dispose();
      }
    },
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      const { surface } = await runWithSurfaceFallback({
        primarySurface: 'responses',
        fallbackSurface: 'chat-completions',
        signal: request.signal,
        execute: async (targetSurface) => {
          const linked = createLinkedAbortSignal(
            createAbortSignal(request.timeoutMs),
            request.signal,
          );
          try {
            const response = await postJson(
              fetchImpl,
              joinEndpointPath(request.baseUrl, getSurfacePath(targetSurface)),
              buildAuthHeaders(request.apiKey),
              buildValidationBody(targetSurface, request.model),
              request.timeoutMs,
              targetSurface,
              linked.signal,
              request.signal,
              AZURE_REDIRECT_BLOCK_MESSAGE,
            );

            if (!response.ok) {
              throw new ProviderValidationHttpError(
                response.status,
                await parseErrorMessage(response, request.apiKey, {
                  signal: linked.signal,
                  externalSignal: request.signal,
                }),
                targetSurface,
              );
            }
            void response.body?.cancel?.().catch(() => undefined);
          } finally {
            linked.dispose();
          }
        },
      });

      return {
        surface,
        message: getAzureSurfaceMessage(surface, 'validate'),
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      const { onDelta } = request as ProviderParseRequestWithStream;
      const azureRequest: ProviderParseRequest = {
        ...request,
        providerPreset: 'azure-openai',
      };

      const { surface: usedSurface, result: structured } = await runWithSurfaceFallback({
        primarySurface: 'responses',
        fallbackSurface: 'chat-completions',
        signal: request.signal,
        execute: async (surface): Promise<StructuredBodyWithReasoning> => {
          const { response, timeout, requestSignal, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
            fetchImpl,
            joinEndpointPath(request.baseUrl, getSurfacePath(surface)),
            buildAuthHeaders(request.apiKey),
            buildParseBody(surface, azureRequest),
            request,
            surface,
            streamTimeoutOptions,
            AZURE_REDIRECT_BLOCK_MESSAGE,
          );

          try {
            throwIfRunCancelled(request.signal);
            if (!response.ok) {
              throw new ProviderValidationHttpError(
                response.status,
                await parseErrorMessage(response, request.apiKey, {
                  signal: requestSignal,
                  externalSignal: request.signal,
                }),
                surface,
              );
            }

            if (timeout) {
              return await readAndParseStreamingBody(
                response,
                surface,
                timeout,
                onDelta,
                'structured',
                request.signal,
                { apiKey: request.apiKey, totalDeadlineSignal },
              );
            }
            return await parseStructuredResult(surface, response, request.signal, requestSignal);
          } catch (error) {
            if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
              throw new ProviderRunCancelledError();
            }
            throw sanitizeAzureHttpError(error, request.apiKey);
          } finally {
            disposeSignal();
            timeout?.dispose();
          }
        },
      });

      return {
        surface: usedSurface,
        message: getAzureSurfaceMessage(usedSurface, 'parse'),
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
      const { chatExtras, responsesExtras } = resolveProviderReasoningExtras(
        'azure-openai',
        request.model,
        request.reasoningEffort,
        profile,
        isThinkingActive,
      );
      const defaultMaxTokens = resolveDefaultAgentStepMaxTokens(
        'azure-openai',
        request.model,
        isThinkingActive,
      );
      const azureRequest: ProviderChatRequest = {
        ...request,
        providerPreset: 'azure-openai',
      };

      const { surface: usedSurface, result: chatMeta } = await runWithSurfaceFallback({
        primarySurface: 'responses',
        fallbackSurface: 'chat-completions',
        signal: request.signal,
        execute: async (surface): Promise<PlainTextWithReasoning> => {
          const { response, timeout, requestSignal, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
            fetchImpl,
            joinEndpointPath(request.baseUrl, getSurfacePath(surface)),
            buildAuthHeaders(request.apiKey),
            buildChatBodyForSurface(
              surface,
              azureRequest,
              profile,
              isThinkingActive,
              chatExtras,
              responsesExtras,
              defaultMaxTokens,
            ),
            request,
            surface,
            streamTimeoutOptions,
            AZURE_REDIRECT_BLOCK_MESSAGE,
          );

          try {
            throwIfRunCancelled(request.signal);
            if (!response.ok) {
              throw new ProviderValidationHttpError(
                response.status,
                await parseErrorMessage(response, request.apiKey, {
                  signal: requestSignal,
                  externalSignal: request.signal,
                }),
                surface,
              );
            }

            if (timeout) {
              return await readAndParseStreamingBody(
                response,
                surface,
                timeout,
                onDelta,
                'plain-text',
                request.signal,
                { apiKey: request.apiKey, totalDeadlineSignal },
              );
            }
            return await extractChatSurfaceMeta(surface, response, request.signal, requestSignal);
          } catch (error) {
            if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
              throw new ProviderRunCancelledError();
            }
            throw sanitizeAzureHttpError(error, request.apiKey);
          } finally {
            disposeSignal();
            timeout?.dispose();
          }
        },
      });

      return {
        surface: usedSurface,
        message: getAzureSurfaceMessage(usedSurface, 'chat'),
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
    runAgentStep: async (
      request: AgentStepRequest,
    ): Promise<AgentStepSuccess> => {
      throwIfRunCancelled(request.signal);
      const ctx = prepareAgentStepContext(request);

      const executeWithSurfaceFallback = async (useXmlFallback: boolean): Promise<AgentStepSuccess> => {
        const { surface, result: parsed } = await runWithSurfaceFallback({
          primarySurface: 'responses',
          fallbackSurface: 'chat-completions',
          signal: request.signal,
          execute: async (targetSurface): Promise<AgentStepParsedResult> => {
            const body = targetSurface === 'responses'
              ? buildResponsesAgentBody(request, ctx, useXmlFallback)
              : buildChatAgentBody(request, ctx, useXmlFallback);

            const { response, timeout, requestSignal, totalDeadlineSignal, disposeSignal } = await postJsonWithStreamSupport(
              fetchImpl,
              joinEndpointPath(request.baseUrl, getSurfacePath(targetSurface)),
              buildAuthHeaders(request.apiKey),
              body,
              request,
              targetSurface,
              streamTimeoutOptions,
              AZURE_REDIRECT_BLOCK_MESSAGE,
            );

            try {
              throwIfRunCancelled(request.signal);
              if (!response.ok) {
                throw new ProviderValidationHttpError(
                  response.status,
                  await parseErrorMessage(response, request.apiKey, {
                    signal: requestSignal,
                    externalSignal: request.signal,
                  }),
                  targetSurface,
                );
              }

              return timeout
                ? await readAgentStepStreamingBody(
                    response,
                    targetSurface,
                    timeout,
                    request.onDelta,
                    useXmlFallback,
                    request.signal,
                    { apiKey: request.apiKey, totalDeadlineSignal },
                  )
                : await readAgentStepNonStreamingBody(
                    response,
                    targetSurface,
                    request.signal,
                    request.apiKey,
                    requestSignal,
                  );
            } catch (error) {
              if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
                throw new ProviderRunCancelledError();
              }
              throw sanitizeAzureHttpError(error, request.apiKey);
            } finally {
              disposeSignal();
              timeout?.dispose();
            }
          },
        });

        return finalizeAgentStepResult(parsed, surface, request, ctx, useXmlFallback);
      };

      const startWithXml = ctx.hasTools && ctx.profile.nativeToolsMode === 'xml-fallback';
      if (startWithXml) {
        return executeWithSurfaceFallback(true);
      }

      try {
        return await executeWithSurfaceFallback(false);
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }

        if (!isNativeToolUnsupportedHttpError(error, ctx.hasTools)) {
          throw error;
        }

        markModelNativeToolUnsupported(request.providerPreset, request.model, request.baseUrl);
        return executeWithSurfaceFallback(true);
      }
    },
  };
};
