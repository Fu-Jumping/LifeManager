import type { AIModelOption, AIProviderKind } from '../../../src/shared/ai/providerTypes';
import { isExplicitAIReasoningEffort } from '../../../src/shared/ai/modelRuntimeSettings';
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
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  extractResponsesPlainTextWithMeta,
  parseResponsesStructuredBodyWithMeta,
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
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    kind: 'azure-openai' satisfies AIProviderKind,
    listModels: async (
      request: ProviderListModelsRequest,
    ): Promise<AIModelOption[]> => {
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/models`, {
          method: 'GET',
          headers: {
            'api-key': request.apiKey,
          },
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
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

      let payload: unknown;
      try {
        payload = await response.json();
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
      } catch (error) {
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
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/responses`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': request.apiKey,
          },
          body: JSON.stringify({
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
          }),
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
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

      const structured = parseResponsesStructuredBodyWithMeta(await response.text());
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
      let response: Response;
      try {
        response = await fetchImpl(`${request.baseUrl}/responses`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': request.apiKey,
          },
          body: JSON.stringify({
            model: request.model,
            input: [
              {
                role: 'system',
                content: [{ type: 'input_text', text: request.systemPrompt }],
              },
              ...request.messages.map((message) => ({
                role: message.role,
                content: [{ type: 'input_text', text: message.content }],
              })),
            ],
            max_output_tokens: request.maxTokens ?? 1200,
            ...(request.enableStreaming ? { stream: true } : {}),
            ...(isExplicitAIReasoningEffort(request.reasoningEffort)
              ? { reasoning: { effort: request.reasoningEffort } }
              : {}),
          }),
          signal: createAbortSignal(request.timeoutMs),
        });
      } catch (error) {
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

      const chatMeta = extractResponsesPlainTextWithMeta(await response.text());
      return {
        surface: 'responses',
        message: '对话完成',
        ...(chatMeta.reasoning ? { reasoning: chatMeta.reasoning } : {}),
        text: chatMeta.value,
      };
    },
  };
};
