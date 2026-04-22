import { getAIProviderPreset } from '../../../src/shared/ai/providerPresets';
import type { AIProviderKind, AIValidationSurface } from '../../../src/shared/ai/providerTypes';
import type {
  AIProviderAdapter,
  ProviderParseRequest,
  ProviderParseSuccess,
  ProviderValidationRequest,
  ProviderValidationSuccess,
} from '../providerRegistry';
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  parseChatCompletionsStructuredBody,
  parseResponsesStructuredBody,
} from './structuredOutput';

const parseErrorMessage = async (response: Response): Promise<string> => {
  try {
    const data = await response.clone().json() as {
      error?: { message?: string };
      message?: string;
    };

    return data.error?.message?.trim()
      || data.message?.trim()
      || response.statusText
      || 'Unknown provider error';
  } catch {
    const text = await response.text();
    return text.trim() || response.statusText || 'Unknown provider error';
  }
};

const createAbortSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }

  return undefined;
};

const postJson = async (
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  surface: AIValidationSurface,
): Promise<Response> => {
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: createAbortSignal(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('timeout');
    }

    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('timeout');
    }

    throw new Error(`network:${surface}`);
  }
};

export const createOpenAICompatibleProvider = (deps: {
  fetchImpl?: typeof fetch;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    kind: 'openai-compatible' satisfies AIProviderKind,
    validateConnection: async (
      request: ProviderValidationRequest,
    ): Promise<ProviderValidationSuccess> => {
      const preset = getAIProviderPreset(request.providerPreset);
      const responsesUrl = `${request.baseUrl}/responses`;
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };

      const responsesResponse = await postJson(
        fetchImpl,
        responsesUrl,
        authHeaders,
        {
          model: request.model,
          input: 'ping',
          max_output_tokens: 1,
        },
        request.timeoutMs,
        'responses',
      );

      if (responsesResponse.ok) {
        return {
          surface: 'responses',
          message: '连接成功',
        };
      }

      const responsesErrorMessage = await parseErrorMessage(responsesResponse);
      const allowFallback = Boolean(preset?.allowChatCompletionsFallback);
      const canFallback =
        allowFallback
        && [400, 404, 405, 422, 501].includes(responsesResponse.status);

      if (!canFallback) {
        throw new ProviderValidationHttpError(
          responsesResponse.status,
          responsesErrorMessage,
          'responses',
        );
      }

      const chatResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}/chat/completions`,
        authHeaders,
        {
          model: request.model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        },
        request.timeoutMs,
        'chat-completions',
      );

      if (!chatResponse.ok) {
        const chatErrorMessage = await parseErrorMessage(chatResponse);
        throw new ProviderValidationHttpError(
          chatResponse.status,
          chatErrorMessage,
          'chat-completions',
        );
      }

      return {
        surface: 'chat-completions',
        message: '连接成功，但当前 endpoint 使用兼容回退链路',
      };
    },
    parseInput: async (
      request: ProviderParseRequest,
    ): Promise<ProviderParseSuccess> => {
      const preset = getAIProviderPreset(request.providerPreset);
      const authHeaders = {
        Authorization: `Bearer ${request.apiKey}`,
      };

      const responsesResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}/responses`,
        authHeaders,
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
          max_output_tokens: 900,
          ...(request.enableStreaming ? { stream: true } : {}),
          text: {
            format: {
              type: 'json_schema',
              name: request.schemaName,
              schema: request.schema,
              strict: true,
            },
          },
        },
        request.timeoutMs,
        'responses',
      );

      if (responsesResponse.ok) {
        return {
          surface: 'responses',
          message: '解析完成',
          rawResult: parseResponsesStructuredBody(await responsesResponse.text()),
        };
      }

      const responsesErrorMessage = await parseErrorMessage(responsesResponse);
      const allowFallback = Boolean(preset?.allowChatCompletionsFallback);
      const canFallback =
        allowFallback
        && [400, 404, 405, 422, 501].includes(responsesResponse.status);

      if (!canFallback) {
        throw new ProviderValidationHttpError(
          responsesResponse.status,
          responsesErrorMessage,
          'responses',
        );
      }

      const chatResponse = await postJson(
        fetchImpl,
        `${request.baseUrl}/chat/completions`,
        authHeaders,
        {
          model: request.model,
          messages: [
            { role: 'system', content: request.systemPrompt },
            { role: 'user', content: request.userPrompt },
          ],
          ...(request.enableStreaming ? { stream: true } : {}),
          response_format: {
            type: 'json_object',
          },
          temperature: 0.2,
          max_tokens: 900,
        },
        request.timeoutMs,
        'chat-completions',
      );

      if (!chatResponse.ok) {
        const chatErrorMessage = await parseErrorMessage(chatResponse);
        throw new ProviderValidationHttpError(
          chatResponse.status,
          chatErrorMessage,
          'chat-completions',
        );
      }

      return {
        surface: 'chat-completions',
        message: '解析完成，但当前 endpoint 使用兼容回退链路',
        rawResult: parseChatCompletionsStructuredBody(await chatResponse.text()),
      };
    },
  };
};
