// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAzureOpenAIProvider } from './azureOpenAI';

const createEventStreamResponse = (chunks: string[]) =>
  new Response(chunks.join('\n'), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
    },
  });

const STREAM_JSON = '{"clarifications":[],"tasks":[],"dailySummaryDraft":null,"tomorrowPlanDraft":null,"weeklyReviewDraft":null,"sleepCandidate":null,"dietCandidates":[],"waterCandidate":null,"unclassifiedText":"azure-stream"}';

describe('azure-openai provider streaming', () => {
  it('parses a Responses API event stream when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({
        'api-key': 'azure-secret',
      });
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'deployment-name',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_azure"}',
        '',
      ]);
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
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
        unclassifiedText: 'azure-stream',
      },
    });
  });
});
