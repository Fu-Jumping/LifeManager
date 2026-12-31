// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { generateReflectionLetterWithAI } from './reflection';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';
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

  // 评测线#8 防复发：观察文本的统计数字与 weekPack 重算不符时降级为线索级（去具体数字），
  // 并在 warnings 注明；不阻断信件生成。
  it('demotes observations with numbers that fail the weekPack verification', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '01:00 以后入睡 4 天，作息整体偏晚。',
              dataStatus: 'sufficient',
              evidence: [],
            },
          ],
          suggestedAction: { title: '本周尝试提前半小时收尾' },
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
        weekPack: createWeekPack({
          sleepSummary: '记录天数 6；平均睡眠时长 7h 15m；平均质量 3.5 / 5；逐日质量 03-10 3分；入睡波动 ±30 分钟；起床波动 ±20 分钟；恢复感均值 3.0 / 5；结构：夜间 7.3h + 午睡 0.2h；凌晨 0 点后入睡 1 天；少于 7 小时 2 天；建议继续保持固定入睡节奏，并持续补记。',
        }),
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
    const observation = result.letter.observations[0];
    expect(observation.dataStatus).toBe('limited');
    expect(observation.text).not.toContain('4 天');
    expect(observation.text).toContain('N');
    expect(result.warnings.join('\n')).toContain('未通过本地数据核对');
  });

  it('keeps a verified observation untouched when its numbers match the pack', async () => {
    const verifiedText = '凌晨 0 点后入睡 1 天，作息整体偏晚但节奏可控。';
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: verifiedText,
              dataStatus: 'sufficient',
              evidence: [],
            },
          ],
          suggestedAction: { title: '保持当前入睡节奏' },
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
        weekPack: createWeekPack({
          sleepSummary: '记录天数 6；平均睡眠时长 7h 15m；平均质量 3.5 / 5；逐日质量 03-10 3分；入睡波动 ±30 分钟；起床波动 ±20 分钟；恢复感均值 3.0 / 5；结构：夜间 7.3h + 午睡 0.2h；凌晨 0 点后入睡 1 天；少于 7 小时 2 天；建议继续保持固定入睡节奏，并持续补记。',
        }),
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
    expect(result.letter.observations[0].text).toBe(verifiedText);
    expect(result.letter.observations[0].dataStatus).toBe('sufficient');
    expect(result.warnings).toEqual([]);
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

describe('AI weekly reflection letter failure reasoning and stream gating', () => {
  it('carries accumulated reasoning into the failure result when parsing fails', async () => {
    // 只有思考增量、没有正文增量：provider 解析抛错时把已累积思考挂到错误对象上，
    // reflection 的 catch 路径透传进失败结果。
    const sseBody = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"写信前先核对周数据"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{}}',
      '',
    ].join('\n');
    const fetchMock = vi.fn(async () =>
      new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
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
      ok: false,
      error: { code: 'invalid-schema' },
      reasoning: '写信前先核对周数据',
    });
  });

  it('forces non-streaming when enableStreaming is set but no runId subscriber exists', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      // 流式为增量上屏服务：无 runId 无订阅者，请求体不得再带 stream 标记。
      expect(body.stream).toBeUndefined();

      return createJsonResponse(200, {
        id: 'resp_reflection',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '本周入睡时间整体提前。',
              dataStatus: 'sufficient',
              evidence: ['睡眠 03-09 至 03-15：记录 6 天'],
            },
          ],
          suggestedAction: { title: '下周尝试 23:30 前入睡' },
          lastWeekReviewComment: '',
          encouragement: '坚持记录本身就值得肯定。',
        }),
      });
    });

    const result = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: true,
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
      error: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('cancels in-flight reflection generation via runId and maps to cancelled', async () => {
    resetAIRunCancellationForTests();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      },
    ));

    const pending = generateReflectionLetterWithAI(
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
        runId: 'run-reflection-cancel',
      },
    );

    expect(cancelAIRun('run-reflection-cancel')).toBe(true);
    const result = await pending;

    expect(result).toMatchObject({
      ok: false,
      message: '已手动停止生成。',
      error: {
        code: 'cancelled',
        retryable: false,
        message: '已手动停止生成。',
      },
    });
  });

  it('passes maxTokens 2400 and polishes em-dashes and cliches out of reflection fields', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return createJsonResponse(200, {
        id: 'resp_polish',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '记录覆盖还不够全——暂时只当线索看，不是你不够努力，而是记录还没跟上。',
              dataStatus: 'limited',
              evidence: [],
            },
          ],
          suggestedAction: {
            title: '明晚试着提前半小时放下手机——先睡个稳觉',
            note: '不要强求满分，先做到一晚就好',
          },
          lastWeekReviewComment: '上周那个小动作完成了一半——比空着强不少。',
          encouragement: '愿意一直留着记录——这份坚持就已经挺实在。',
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
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(capturedBody?.max_output_tokens).toBe(2400);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.letter.observations[0]?.text).not.toContain('——');
    expect(result.letter.observations[0]?.text).not.toMatch(/不是[^，。]+而是/);
    expect(result.letter.suggestedAction.title).not.toContain('——');
    expect(result.letter.lastWeekReviewComment).not.toContain('——');
    expect(result.letter.encouragement).not.toContain('——');
  });

  it('AIBE-2: blocks SSRF, metadata, embedded-credential, IPv4-compatible IPv6, and non-loopback http URLs before network calls while allowing loopback http', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_local',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '本周睡眠记录完整。',
              dataStatus: 'sufficient',
              evidence: ['睡眠 03-09 至 03-15'],
            },
          ],
          suggestedAction: { title: '继续保持规律作息' },
          lastWeekReviewComment: '',
          encouragement: '做得不错。',
        }),
      }),
    );

    const blockedUrls = [
      'http://169.254.169.254/latest',
      'http://metadata.google.internal/v1',
      'https://[fd00:ec2::254]/v1',
      'https://100.100.100.200/v1',
      'http://0.0.0.0:8080/v1',
      'https://[::169.254.169.254]/v1',
      'https://[::127.0.0.1]/v1',
      'https://user:pass@evil.example/v1',
      'http://evil.example/v1',
    ];

    for (const baseUrl of blockedUrls) {
      const res = await generateReflectionLetterWithAI(
        {
          providerPreset: 'custom-openai-compatible',
          baseUrl,
          model: 'test-model',
          currentDate: '2026-03-15',
          timezone: 'Asia/Shanghai',
          weekPack: createWeekPack(),
        },
        {
          apiKey: 'sk-secret',
          registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        },
      );
      expect(res.ok).toBe(false);
      expect(res.error?.code).toBe('missing-base-url');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const localRes = await generateReflectionLetterWithAI(
      {
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack(),
      },
      {
        apiKey: 'ollama',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );
    expect(localRes.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('AI-086: aborts immediately via external AbortSignal without requiring runId', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      },
    ));

    const pending = generateReflectionLetterWithAI(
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
        signal: controller.signal,
      },
    );

    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'cancelled', retryable: false },
    });
  });

  it('AI-088: demotes only the unverified numeric segment and preserves dates and other valid numbers', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_demote_targeted',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'sleep',
              text: '2026-03-09 至 2026-03-15 凌晨 0 点后入睡 5 天，少于 7 小时 2 天。',
              dataStatus: 'sufficient',
              evidence: [],
            },
          ],
          suggestedAction: { title: '提前半小时上床' },
          lastWeekReviewComment: '',
          encouragement: '慢慢来。',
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
        weekPack: createWeekPack({
          sleepSummary: '记录天数 6；平均睡眠时长 7h 15m；凌晨 0 点后入睡 1 天；少于 7 小时 2 天。',
        }),
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const text = result.letter.observations[0]!.text;
    expect(text).toContain('2026-03-09 至 2026-03-15');
    expect(text).toContain('凌晨 0 点后入睡 N 天');
    expect(text).toContain('少于 7 小时 2 天');
    expect(result.letter.observations[0]!.dataStatus).toBe('limited');
  });

  it('LM-036: redacts raw API keys, Bearer tokens, and query api_key from plain thrown errors and stream error deltas', async () => {
    const rawKey = 'sk-reflect-ultra-secret-987654';
    const leakedMsg = `connect failed https://proxy.example/v1/responses?api_key=${rawKey} header Authorization: Bearer ${rawKey}`;
    const streamDeltas: Array<{ kind: string; payload: string }> = [];
    const { setupAIStreamBridge, resetAIStreamBridgeForTests } = await import('./streamBridge');
    setupAIStreamBridge({
      getWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (_channel, delta) => {
            streamDeltas.push({ kind: delta.kind, payload: String(delta.payload ?? '') });
          },
        },
      }),
    });

    try {
      const registry = createProviderRegistry();
      const adapter = registry.get('openai-compatible');
      vi.spyOn(adapter, 'parseInput').mockRejectedValueOnce(new Error(leakedMsg));

      const result = await generateReflectionLetterWithAI(
        {
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          currentDate: '2026-03-15',
          timezone: 'Asia/Shanghai',
          enableStreaming: true,
          weekPack: createWeekPack({}),
        },
        {
          apiKey: rawKey,
          runId: 'run-lm-036',
          registry,
        },
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error?.message).not.toContain(rawKey);
      expect(result.message).not.toContain(rawKey);
      const errDeltas = streamDeltas.filter((d) => d.kind === 'error');
      expect(errDeltas.length).toBeGreaterThan(0);
      expect(errDeltas.map((d) => d.payload).join('\n')).not.toContain(rawKey);
    } finally {
      resetAIStreamBridgeForTests();
      vi.restoreAllMocks();
    }
  });

  it('LM-108: rejects concurrent reflection calls cleanly and suppresses stream deltas when enableStreaming is false', async () => {
    const streamDeltas: Array<{ kind: string; payload: string }> = [];
    const { setupAIStreamBridge, resetAIStreamBridgeForTests } = await import('./streamBridge');
    setupAIStreamBridge({
      getWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (_channel, delta) => {
            streamDeltas.push({ kind: delta.kind, payload: String(delta.payload ?? '') });
          },
        },
      }),
    });

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const fetchMock = vi.fn(async () => {
      await gate;
      return createJsonResponse(200, {
        id: 'resp_lock',
        output_text: JSON.stringify({
          observations: [{ dimension: 'sleep', text: '稳步改善', dataStatus: 'sufficient', evidence: [] }],
          suggestedAction: { title: '继续保持' },
          lastWeekReviewComment: '',
          encouragement: '不错。',
        }),
      });
    });
    const registry = createProviderRegistry({ fetchImpl: fetchMock as typeof fetch });
    const req = {
      providerPreset: 'openai' as const,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      currentDate: '2026-03-15',
      timezone: 'Asia/Shanghai',
      enableStreaming: false,
      weekPack: createWeekPack({}),
    };

    try {
      const firstPromise = generateReflectionLetterWithAI(req, {
        apiKey: 'sk-openai',
        runId: 'run-lm-108-nonstream',
        registry,
      });
      const secondResult = await generateReflectionLetterWithAI(req, {
        apiKey: 'sk-openai',
        runId: 'run-lm-108-second',
        registry,
      });
      expect(secondResult.ok).toBe(false);
      if (!secondResult.ok) {
        expect(secondResult.error?.message).toContain('正在生成回顾信');
      }
      releaseFirst();
      const firstResult = await firstPromise;
      expect(firstResult.ok).toBe(true);
      expect(streamDeltas).toEqual([]);
    } finally {
      releaseFirst();
      resetAIStreamBridgeForTests();
    }
  });

  it('skips negated claims when demoting mismatched reflection numbers and classifies non-object JSON arrays as invalid-schema', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_demote_negated',
        output_text: JSON.stringify({
          observations: [
            {
              dimension: 'water',
              text: '本周未达标 2 天，达标 2 天。',
              dataStatus: 'sufficient',
              evidence: [],
            },
          ],
          suggestedAction: { title: '下午多喝一杯水' },
          lastWeekReviewComment: '',
          encouragement: '稳步前进。',
        }),
      }),
    );

    const res = await generateReflectionLetterWithAI(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        currentDate: '2026-03-15',
        timezone: 'Asia/Shanghai',
        weekPack: createWeekPack({
          waterSummary: '本周饮水记录 5 天，达标 3 天，平均摄入量 1800 ml。',
        }),
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.letter.observations[0]?.text).toBe('本周未达标 2 天，达标 N 天。');
    }

    const arrayRegistry = createProviderRegistry();
    vi.spyOn(arrayRegistry.get('openai-compatible'), 'parseInput').mockResolvedValueOnce({
      surface: 'responses',
      rawResult: '[1,2]',
    } as never);
    try {
      const schemaRes = await generateReflectionLetterWithAI(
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
          registry: arrayRegistry,
        },
      );
      expect(schemaRes.ok).toBe(false);
      if (!schemaRes.ok) {
        expect(schemaRes.error?.code).toBe('invalid-schema');
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
});
