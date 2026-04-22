import type { AIProviderKind } from '../../../src/shared/ai/providerTypes';
import type {
  AIProviderAdapter,
  ProviderParseRequest,
  ProviderParseSuccess,
  ProviderValidationRequest,
  ProviderValidationSuccess,
} from '../providerRegistry';
import { ProviderValidationHttpError } from '../providerRegistry';
import { parseResponsesStructuredBody } from './structuredOutput';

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

export const createAzureOpenAIProvider = (deps: {
  fetchImpl?: typeof fetch;
} = {}): AIProviderAdapter => {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    kind: 'azure-openai' satisfies AIProviderKind,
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

      return {
        surface: 'responses',
        message: '解析完成',
        rawResult: parseResponsesStructuredBody(await response.text()),
      };
    },
  };
};
