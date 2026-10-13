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

// R2 真实模型折叠形状（artifacts/eval/r2-dev-server.log 样本 1）：整信字符串 + 按维度证据对象 + detail 别名。
const FOLDED_REFLECTION_RAW = {
  letter:
    '这一周，你在任务上完成了三分之二，专注时间虽然不长，但每一次投入都是真实的积累。'
    + '睡眠平均7小时，饮食记录了5天，饮水达标4天，这些日常的小坚持都在悄悄支撑着你。'
    + '习惯打卡2次，日记没有记录，这些空白也是本周的一部分，没有关系。'
    + '整体来看，你在忙碌中保持了一定的节奏，值得肯定。',
  evidence: {
    task: '本周任务3项，完成2项，覆盖100%',
    focus: '本周专注90分钟，覆盖50%',
    sleep: '本周睡眠平均7小时，覆盖70%',
    diet: '本周饮食记录5天，覆盖60%',
    water: '本周饮水达标4天，覆盖40%',
    habit: '本周习惯打卡2次，覆盖30%',
    diary: '本周没有日记，覆盖50%',
  },
  dataStatus: {
    task: 'sufficient',
    focus: 'limited',
    sleep: 'sufficient',
    diet: 'limited',
    water: 'limited',
    habit: 'limited',
    diary: 'limited',
  },
  suggestedAction: {
    title: '本周尝试在睡前写下三行日记',
    detail: '哪怕只是简单记录今天的一件小事，也能让这一天的痕迹更清晰。',
  },
  lastWeekReviewComment: '',
  encouragement:
    '这一周你完成了两项任务，睡眠也保持了7小时的平均水平，这些实实在在的进展值得你为自己感到高兴。',
};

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
    expect(result.message).toBe('AI 返回的反思信缺少观察或建议行动');
  });

  it('rebuilds the R2 folded DeepSeek payload into a valid letter', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const userMessage = body.input?.[1]?.content?.[0]?.text as string;
      expect(userMessage).toContain('用户本次要求：只复盘学习，别提吃饭睡觉');

      return createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify(FOLDED_REFLECTION_RAW),
      });
    });

    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack({
          coverage: {
            task: 0.43,
            focus: 0.14,
            sleep: 0.71,
            diet: 0.57,
            water: 0.43,
            habit: 0.29,
            journal: 0.29,
          },
        }),
        userRequest: '只复盘学习，别提吃饭睡觉',
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.letter.observations).toHaveLength(1);
    expect(result.letter.observations[0]).toMatchObject({
      dimension: 'overall',
      dataStatus: 'limited',
    });
    expect(result.letter.observations[0].evidence[0]).toBe('任务：本周任务3项，完成2项，覆盖100%');
    expect(result.letter.suggestedAction.title).toBe('本周尝试在睡前写下三行日记');
    expect(result.letter.suggestedAction.note).toBe(
      '哪怕只是简单记录今天的一件小事，也能让这一天的痕迹更清晰。',
    );
    expect(result.letter.encouragement).toContain('值得你为自己感到高兴');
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

describe('AI weekly reflection letter reasoning capture', () => {
  it('carries provider reasoning into the reflection success result', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      id: 'resp_reflection_reasoning',
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: '写信前先核对周数据' }],
        },
        {
          type: 'message',
          content: [{
            type: 'output_text',
            text: JSON.stringify({
              observations: [
                {
                  dimension: 'sleep',
                  text: '本周入睡时间整体提前。',
                  dataStatus: 'sufficient',
                  evidence: ['睡眠 03-09 至 03-15：记录 6 天'],
                },
              ],
              suggestedAction: {
                title: '下周尝试 23:30 前入睡',
                note: '只比本周提前 15 分钟',
              },
              lastWeekReviewComment: '',
              encouragement: '坚持记录本身就值得肯定。',
            }),
          }],
        },
      ],
    }));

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
      ok: true,
      reasoning: '写信前先核对周数据',
    });
  });
});
