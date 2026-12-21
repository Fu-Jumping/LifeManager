import type { AIModelOption, AIProviderKind } from '../../../src/shared/ai/providerTypes';
import { isExplicitAIReasoningEffort } from '../../../src/shared/ai/modelRuntimeSettings';
import { markModelNativeToolUnsupported } from '../../../src/shared/ai/agentModelCapabilities';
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
  formatSafeErrorSnippet,
  isRedirectStatus,
  readBoundedJson,
  readBoundedText,
} from '../networkSafety';

const MAX_AZURE_RESPONSE_BYTES = 16 * 1024 * 1024;
import {
  createSseDeltaFeeder,
  extractResponsesPlainTextWithMeta,
  parseResponsesStructuredBodyWithMeta,
} from './structuredOutput';
import type {
  PlainTextWithReasoning,
  ProviderChatRequestWithStream,
  ProviderParseRequestWithStream,
  ProviderStreamDeltaCallbacks,
  StructuredBodyWithReasoning,
} from './structuredOutput';
// 与 openai-compatible 面共享的流式读取与拆分超时/取消组合实现（同为 responses SSE 面）。
import {
  buildResponsesAgentBody,
  createAbortSignal,
  createLinkedAbortSignal,
  createStreamTimeoutController,
  finalizeAgentStepResult,
  resolveDefaultAgentStepMaxTokens,
  isNativeToolUnsupportedHttpError,
  prepareAgentStepContext,
  readAgentStepNonStreamingBody,
  readAgentStepStreamingBody,
  readStreamingResponseText,
  throwIfRunCancelled,
  type StreamTimeoutController,
  type StreamTimeoutOptions,
} from './openaiCompatible';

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

const normalizeModelOptions = (value: unknown): AIModelOption[] => {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { data?: unknown }).data)) {
    throw new Error('bad-response');
  }

  const seen = new Set<string>();
  const models: AIModelOption[] = [];

  for (const item of (value as { data: unknown[] }).data) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const id = typeof (item as { id?: unknown }).id === 'string'
      ? (item as { id: string }).id.trim()
      : '';

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    models.push({
      id,
      label: id,
    });
  }

  if (models.length === 0) {
    throw new Error('bad-response');
  }

  return models;
};

export const createAzureOpenAIProvider = (deps: {
  fetchImpl?: typeof fetch;
  /** 流式拆分超时可注入（测试用短时长验证语义），缺省 20s 首包 / 45s 间隔。 */
  streamTimeouts?: StreamTimeoutOptions;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const streamTimeoutOptions: StreamTimeoutOptions = deps.streamTimeouts ?? {};

  /** 发起 responses 请求：流式走拆分超时信号，非流式保持全程 AbortSignal.timeout，并联合外部取消信号。 */
  const postResponsesJson = async (
    url: string,
    apiKey: string,
    body: Record<string, unknown>,
    request: { timeoutMs: number; enableStreaming?: boolean; signal?: AbortSignal },
  ): Promise<{
    response: Response;
    timeout: StreamTimeoutController | null;
    disposeSignal: () => void;
  }> => {
    throwIfRunCancelled(request.signal);

    if (request.enableStreaming !== true) {
      const linked = createLinkedAbortSignal(
        createAbortSignal(request.timeoutMs),
        request.signal,
      );
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: linked.signal,
        });
        if (isRedirectStatus(response.status)) {
          throw new ProviderValidationHttpError(
            response.status,
            'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
            'responses',
          );
        }
      } catch (error) {
        linked.dispose();
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }
      return { response, timeout: null, disposeSignal: linked.dispose };
    }

    const timeout = createStreamTimeoutController(streamTimeoutOptions);
    const totalDeadlineSignal = createAbortSignal(request.timeoutMs);
    const deadlineLinked = createLinkedAbortSignal(timeout.signal, totalDeadlineSignal);
    const linked = createLinkedAbortSignal(deadlineLinked.signal, request.signal);
    const disposeAll = () => {
      linked.dispose();
      deadlineLinked.dispose();
    };
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: linked.signal,
      });
      if (isRedirectStatus(response.status)) {
        throw new ProviderValidationHttpError(
          response.status,
          'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
          'responses',
        );
      }
      return { response, timeout, disposeSignal: disposeAll };
    } catch (error) {
      disposeAll();
      timeout.dispose();
      if (error instanceof ProviderValidationHttpError) {
        throw error;
      }
      if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('timeout');
      }

      throw new Error('network:responses');
    }
  };

  /** 流式成功响应读取 + 既有整段解析（最终结果语义与旧路径完全一致）。 */
  const readAndParseStreamingBody = async <T>(
    response: Response,
    timeout: StreamTimeoutController,
    onDelta: ProviderStreamDeltaCallbacks | undefined,
    parse: (text: string, callbacks?: ProviderStreamDeltaCallbacks) => T,
    externalSignal?: AbortSignal,
  ): Promise<T> => {
    try {
      const feeder = onDelta
        ? createSseDeltaFeeder({ forResponses: true }, onDelta)
        : null;
      const text = await readStreamingResponseText(response, {
        timeout,
        feeder,
        externalSignal,
      });
      // 回调只由 feeder 实时派发一次；最终整段解析不再重放，避免上层增量翻倍。
      return parse(text);
    } finally {
      timeout.dispose();
    }
  };

  const readNonStreamingText = async (
    response: Response,
    externalSignal?: AbortSignal,
  ): Promise<string> => {
    throwIfRunCancelled(externalSignal);
    let text: string;
    try {
      text = await readBoundedText(response, MAX_AZURE_RESPONSE_BYTES);
    } catch (error) {
      if (error instanceof ProviderRunCancelledError || externalSignal?.aborted) {
        throw new ProviderRunCancelledError();
      }
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('timeout');
      }
      throw error;
    }
    throwIfRunCancelled(externalSignal);
    return text;
  };

  return {
    kind: 'azure-openai' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ): Promise<AIModelOption[]> => {
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/models`, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'api-key': request.apiKey,
          },
          signal: createAbortSignal(request.timeoutMs),
        });
        if (isRedirectStatus(response.status)) {
          throw new ProviderValidationHttpError(
            response.status,
            'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
            'responses',
          );
        }
      } catch (error) {
        if (error instanceof ProviderValidationHttpError) {
          throw error;
        }
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response, request.apiKey),
          'responses',
        );
      }

      let payload: unknown;
      try {
        payload = await readBoundedJson(response, MAX_AZURE_RESPONSE_BYTES);
      } catch {
        throw new Error('bad-response');
      }

      return normalizeModelOptions(payload);
    },
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/responses`, {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'api-key': request.apiKey,
          },
          body: JSON.stringify({
            model: request.model,
            input: 'ping',
            max_output_tokens: 1,
          }),
          signal: createAbortSignal(request.timeoutMs),
        });
        if (isRedirectStatus(response.status)) {
          throw new ProviderValidationHttpError(
            response.status,
            'Azure 服务地址发生重定向，为防止密钥泄露已拦截，请填写最终地址。',
            'responses',
          );
        }
      } catch (error) {
        if (error instanceof ProviderValidationHttpError) {
          throw error;
        }
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout');
        }

        throw new Error('network:responses');
      }

      if (!response.ok) {
        throw new ProviderValidationHttpError(
          response.status,
          await parseErrorMessage(response),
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
      const { response, timeout, disposeSignal } = await postResponsesJson(
        `${request.baseUrl}/responses`,
        request.apiKey,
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
          max_output_tokens: request.maxTokens ?? 900,
          ...(request.enableStreaming ? { stream: true } : {}),
          ...(isExplicitAIReasoningEffort(request.reasoningEffort)
            ? { reasoning: { effort: request.reasoningEffort } }
            : {}),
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
      );

      let structured: StructuredBodyWithReasoning;
      try {
        throwIfRunCancelled(request.signal);
        if (!response.ok) {
          throw new ProviderValidationHttpError(
            response.status,
            await parseErrorMessage(response),
            'responses',
          );
        }

        if (timeout) {
          structured = await readAndParseStreamingBody(
            response,
            timeout,
            onDelta,
            (text, callbacks) => parseResponsesStructuredBodyWithMeta(text, callbacks),
            request.signal,
          );
        } else {
          structured = parseResponsesStructuredBodyWithMeta(
            await readNonStreamingText(response, request.signal),
          );
        }
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        throw error;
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
      const { response, timeout, disposeSignal } = await postResponsesJson(
        `${request.baseUrl}/responses`,
        request.apiKey,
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
              isExplicitAIReasoningEffort(request.reasoningEffort),
            ),
          ...(request.enableStreaming ? { stream: true } : {}),
          ...(isExplicitAIReasoningEffort(request.reasoningEffort)
            ? { reasoning: { effort: request.reasoningEffort } }
            : {}),
        },
        request,
      );

      let chatMeta: PlainTextWithReasoning;
      try {
        throwIfRunCancelled(request.signal);
        if (!response.ok) {
          throw new ProviderValidationHttpError(
            response.status,
            await parseErrorMessage(response),
            'responses',
          );
        }

        if (timeout) {
          chatMeta = await readAndParseStreamingBody(
            response,
            timeout,
            onDelta,
            (text, callbacks) => extractResponsesPlainTextWithMeta(text, callbacks),
            request.signal,
          );
        } else {
          chatMeta = extractResponsesPlainTextWithMeta(
            await readNonStreamingText(response, request.signal),
          );
        }
      } catch (error) {
        if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
          throw new ProviderRunCancelledError();
        }
        throw error;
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
        const { response, timeout, disposeSignal } = await postResponsesJson(
          `${request.baseUrl}/responses`,
          request.apiKey,
          body,
          request,
        );

        try {
          throwIfRunCancelled(request.signal);
          if (!response.ok) {
            throw new ProviderValidationHttpError(
              response.status,
              await parseErrorMessage(response),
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
            )
            : await readAgentStepNonStreamingBody(response, 'responses', request.signal);

          return finalizeAgentStepResult(parsed, 'responses', request, ctx, useXmlFallback);
        } catch (error) {
          if (error instanceof ProviderRunCancelledError || request.signal?.aborted) {
            throw new ProviderRunCancelledError();
          }
          throw error;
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

        markModelNativeToolUnsupported(request.providerPreset, request.model);
        return runSingleAttempt(true);
      }
    },
  };
};
