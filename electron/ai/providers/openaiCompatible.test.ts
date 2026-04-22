// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createOpenAICompatibleProvider } from './openaiCompatible';

const createEventStreamResponse = (chunks: string[]) =>
  new Response(chunks.join('\n'), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
    },
  });

const STREAM_JSON = '{"clarifications":[],"tasks":[],"dailySummaryDraft":null,"tomorrowPlanDraft":null,"weeklyReviewDraft":null,"sleepCandidate":null,"dietCandidates":[],"waterCandidate":null,"unclassifiedText":"stream"}';

describe('openai-compatible provider streaming', () => {
  it('parses a Responses API event stream when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'gpt-4.1-mini',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_1"}',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      surface: 'responses',
      message: '解析完成',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('parses a chat-completions event stream after fallback when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.endsWith('/responses')) {
        return new Response(JSON.stringify({
          error: {
            message: 'Not Found',
          },
        }), {
          status: 404,
          headers: {
            'content-type': 'application/json',
          },
        });
      }

      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'relay-model',
        stream: true,
      });

      return createEventStreamResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: STREAM_JSON,
              },
            },
          ],
        })}`,
        '',
        'data: [DONE]',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'custom-openai-compatible',
      baseUrl: 'https://relay.example.com/v1',
      model: 'relay-model',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      surface: 'chat-completions',
      message: '解析完成，但当前 endpoint 使用兼容回退链路',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });
});
