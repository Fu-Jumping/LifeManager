// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { generateReflectionLetterWithAI } from './reflection';
import type { WeeklyReflectionPack } from '../../src/types/ai';

const createWeekPack = (overrides: Partial<WeeklyReflectionPack> = {}): WeeklyReflectionPack => ({
  weekStart: '2026-03-09',
  weekEnd: '2026-03-15',
  coverage: {
    task: 1,
    focus: 0.86,
    sleep: 0.86,
    diet: 0.71,
    water: 0.57,
    habit: 0.43,
    journal: 0.29,
  },
  derivedFrom: ['tasks', 'sleepRecords'],
  taskSummary: '本周任务 10 项，完成 6 项，跳过 1 项，完成率 60%',
  focusSummary: '本周专注 300 分钟（约 5.0 小时），覆盖 5 天',
  sleepSummary: '记录天数 6；平均睡眠时长 7小时15分钟',
  dietSummary: '记录天数 5',
  waterSummary: '记录天数 4',
  habitSummary: '本周习惯打卡 3 次，覆盖 3 天',
  journalMeta: {
    count: 2,
    entries: [
      { date: '2026-03-10', length: 120 },
      { date: '2026-03-12', length: 80 },
    ],
  },
  memoryCardTitles: ['晚睡常伴随任务堆积'],
  lastWeek: null,
  ...overrides,
});

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

describe('AI weekly reflection letter', () => {
  it('generates a letter through the structured Responses path', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');

      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: 'gpt-4.1-mini',
        text: {
          format: {
            type: 'json_schema',
          },
        },
      });

      const userMessage = body.input?.[1]?.content?.[0]?.text as string;
      expect(userMessage).toContain('2026-03-09');
      expect(userMessage).toContain('本周任务 10 项');
      expect(userMessage).toContain('已确认记忆卡标题：晚睡常伴随任务堆积');

      return createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '本周入睡时间比上周整体提前，睡眠记录比较完整。',
              dataStatus: 'sufficient',
              evidence: ['睡眠 03-09 至 03-15：记录 6 天，平均 7 小时 15 分钟'],
            },
          ],
          suggestedAction: {
            title: '下周尝试 23:30 前入睡',
            note: '只比本周提前 15 分钟',
          },
          lastWeekReviewComment: '',
          encouragement: '你本周记了 6 天睡眠，坚持记录本身就值得肯定。',
        }),
      });
    });

    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack(),
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-03-15T21:00:00.000Z',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      error: null,
    });
    if (!result.ok) {
      return;
    }
    expect(result.letter.observations).toHaveLength(1);
    expect(result.letter.observations[0]).toMatchObject({
      dimension: 'sleep',
      dataStatus: 'sufficient',
    });
    expect(result.letter.suggestedAction.title).toBe('下周尝试 23:30 前入睡');
  });

  it('downgrades self-reported sufficient observations when local coverage is low', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'habit',
              text: '习惯打卡似乎不太稳定。',
              dataStatus: 'sufficient',
              evidence: ['习惯 03-09 至 03-15：打卡 3 次'],
            },
          ],
          suggestedAction: { title: '下周固定一个习惯打卡时间' },
          lastWeekReviewComment: '',
          encouragement: '继续加油。',
        }),
      }),
    );

    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack({ coverage: { ...createWeekPack().coverage, habit: 0.43 } }),
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.letter.observations[0].dataStatus).toBe('limited');
    }
  });

  it('fails with missing-api-key before any network call', async () => {
    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack(),
      },
      { apiKey: null },
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'missing-api-key' },
      letter: {
        observations: [],
        suggestedAction: { title: '' },
      },
    });
  });

  it('rejects letters without observations or a suggested action', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [],
          suggestedAction: { title: '' },
          lastWeekReviewComment: '',
          encouragement: '',
        }),
      }),
    );

    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack(),
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'invalid-schema' },
    });
  });

  it('never includes journal excerpts in the outgoing prompt by default', async () => {
    let capturedUserPrompt = '';
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      capturedUserPrompt = body.input?.[1]?.content?.[0]?.text as string;

      return createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'overall',
              text: '本周记录覆盖较好。',
              dataStatus: 'sufficient',
              evidence: ['任务完成率 60%'],
            },
          ],
          suggestedAction: { title: '继续保持记录节奏' },
          lastWeekReviewComment: '',
          encouragement: '加油。',
        }),
      });
    });

    const weekPack = createWeekPack({
      journalMeta: {
        count: 1,
        entries: [{ date: '2026-03-10', length: 40 }],
      },
    });

    await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack,
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(capturedUserPrompt).toContain('2026-03-10：40 字');
    expect(capturedUserPrompt).not.toContain('开头：「');
  });
});
