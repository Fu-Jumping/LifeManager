// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAIStreamDelta } from './streamBridge';
import { createProviderRegistry } from './providerRegistry';
import { coachWithAI } from './coach';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';

// 流事件出口替换为可观测的 mock（渲染端订阅不在本文件测试范围）。
vi.mock('./streamBridge', () => ({ sendAIStreamDelta: vi.fn() }));

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

const createCoachInput = (): Parameters<typeof coachWithAI>[0] => ({
  providerPreset: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  input: '帮我安排下周高数复习',
  context: {
    currentDate: '2026-04-19',
    timezone: 'Asia/Shanghai',
    currentPage: 'calendar',
    sourceLabel: '周历面板',
    sourceIntent: '围绕课程和这周安排整理内容',
    contextSummary: '当前周课程较多，高数推进偏慢。',
  },
  contextPack: {
    source: 'calendar',
    activeDate: '2026-04-19',
    summary: [
      'source=calendar',
      'academic overview: semester 2026 春季学期 week 9 | courses 1 | open study tasks 2 | overdue 0',
    ].join('\n'),
    activeMemories: [],
    evidence: [
      {
        id: 'system:academic-overview',
        sourceType: 'systemSummary',
        sourceId: 'academic-overview',
        title: '学业概览',
        summary: 'semester 2026 春季学期 week 9 | courses 1 | open study tasks 2 | overdue 0',
        date: '2026-04-19',
      },
      {
        id: 'course:course-1',
        sourceType: 'course',
        sourceId: 'course-1',
        title: '高等数学',
        summary: 'teacher 王老师 | semester 2026 春季学期 | weekday 1 08:00-09:40 A-301',
        date: '2026-04-18',
      },
      {
        id: 'task:task-1',
        sourceType: 'task',
        sourceId: 'task-1',
        title: '整理高数错题',
        summary: 'todo | plan 2026-04-19',
        date: '2026-04-19',
      },
    ],
  },
});

describe('AI academic coach', () => {
  it('runs the coach prompt through the structured Responses path', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');
      expect(init?.method).toBe('POST');

      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: 'gpt-4.1-mini',
        input: expect.any(Array),
        text: {
          format: {
            type: 'json_schema',
            strict: true,
          },
        },
      });

      const systemMessage = body.input?.[0]?.content?.[0]?.text as string;
      const userMessage = body.input?.[1]?.content?.[0]?.text as string;
      expect(systemMessage).toContain('课程推进建议');
      expect(systemMessage).toContain('复习拆解');
      expect(systemMessage).toContain('考试/作业提醒');
      expect(userMessage).toContain('高等数学');
      expect(userMessage).toContain('整理高数错题');
      expect(userMessage).toContain('学业概览');

      return createJsonResponse(200, {
        id: 'resp_coach',
        output_text: JSON.stringify({
          summary: '先补高数，再处理英语阅读。',
          suggestions: ['先完成高数第 3 章复习'],
          clarifications: [],
          taskCandidates: [
            {
              title: '高数第 3 章复习',
              scene: 'study',
              estimatedMinutes: 90,
              isDailyPlan: false,
            },
          ],
          taskUpdates: [],
          memoryDrafts: [],
        }),
      });
    });

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-19T12:00:00.000Z',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      surface: 'responses',
      readiness: 'green',
      coachedAt: '2026-04-19T12:00:00.000Z',
      error: null,
      coached: {
        summary: '先补高数，再处理英语阅读。',
        suggestions: ['先完成高数第 3 章复习'],
      },
    });
    expect(result.coached.taskCandidates[0]).toMatchObject({
      title: '高数第 3 章复习',
      scene: 'study',
    });
  });

  it('retries once with a structure note when the first output is not JSON', async () => {
    const validCoachPayload = {
      summary: '先补高数，再处理英语阅读。',
      suggestions: ['先完成高数第 3 章复习'],
      clarifications: [],
      taskCandidates: [],
      taskUpdates: [],
      memoryDrafts: [],
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (fetchMock.mock.calls.length === 1) {
        return createJsonResponse(200, {
          id: 'resp_coach_invalid',
          output_text: '这一周先从高数开始吧，每天安排 90 分钟。',
        });
      }

      const body = JSON.parse(String(init?.body));
      const userMessage = body.input?.[1]?.content?.[0]?.text as string;
      expect(userMessage).toContain('上一次输出没有符合要求的 JSON 结构');
      expect(userMessage).toContain('帮我安排下周高数复习');

      return createJsonResponse(200, {
        id: 'resp_coach_retry',
        output_text: JSON.stringify(validCoachPayload),
      });
    });

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: true,
      coached: {
        summary: '先补高数，再处理英语阅读。',
      },
    });
  });

  it('retries once when the first payload normalizes to empty content', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        return createJsonResponse(200, {
          id: 'resp_coach_folded',
          output_text: JSON.stringify({ letter: '折叠成未知字段的陪跑输出' }),
        });
      }

      return createJsonResponse(200, {
        id: 'resp_coach_retry',
        output_text: JSON.stringify({
          summary: '睡眠偏晚，建议先把入睡时间提前。',
          suggestions: ['本周尝试 23:30 前入睡'],
          clarifications: [],
          taskCandidates: [],
          taskUpdates: [],
          memoryDrafts: [],
        }),
      });
    });

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.coached.summary).toContain('入睡时间提前');
    }
  });

  it('reports the structure failure honestly when the retry also fails', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'resp_coach_invalid',
        output_text: '模型两次都输出了纯文本。',
      }),
    );

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'invalid-json' },
    });
    expect(result.message).toContain('invalid JSON');
  });
});

describe('AI academic coach reasoning capture', () => {
  it('carries provider reasoning into the coach success result', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      id: 'resp_coach_reasoning',
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: '先判断学业优先级' }],
        },
        {
          type: 'message',
          content: [{
            type: 'output_text',
            text: JSON.stringify({
              summary: '先补高数，再处理英语阅读。',
              suggestions: ['先完成高数第 3 章复习'],
              clarifications: [],
              taskCandidates: [],
              taskUpdates: [],
              memoryDrafts: [],
            }),
          }],
        },
      ],
    }));

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      reasoning: '先判断学业优先级',
    });
  });
});

// 重试换新请求前先发 reset 清空渲染端已累积的正文/思考，再发本次尝试的状态文案。
describe('AI academic coach stream retry events', () => {
  beforeEach(() => {
    vi.mocked(sendAIStreamDelta).mockClear();
  });

  it('emits reset + status before each structure retry when a runId exists', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        // 第一次输出纯文本 → 结构纠偏重试一。
        return createJsonResponse(200, {
          id: 'resp_coach_text',
          output_text: '先补高数，每天安排 90 分钟。',
        });
      }
      if (fetchMock.mock.calls.length === 2) {
        // 第二次输出折叠形状（归一化为空）→ 结构纠偏重试二。
        return createJsonResponse(200, {
          id: 'resp_coach_folded',
          output_text: JSON.stringify({ letter: '折叠成未知字段的陪跑输出' }),
        });
      }
      return createJsonResponse(200, {
        id: 'resp_coach_retry',
        output_text: JSON.stringify({
          summary: '先补高数，再处理英语阅读。',
          suggestions: [],
          clarifications: [],
          taskCandidates: [],
          taskUpdates: [],
          memoryDrafts: [],
        }),
      });
    });

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        runId: 'run-coach-retry',
      },
    );

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const events = vi.mocked(sendAIStreamDelta).mock.calls.filter(
      ([runId]) => runId === 'run-coach-retry',
    );
    // 两次纠偏重试各发一对 reset+status；成功收尾的 done 事件为既有行为。
    expect(events.map(([, input]) => input.kind)).toEqual([
      'reset',
      'status',
      'reset',
      'status',
      'done',
    ]);
    expect(events.map(([, input]) => input.payload)).toEqual([
      '',
      '结构纠偏重试中…',
      '',
      '结构纠偏重试中…',
      '',
    ]);
  });
});

describe('AI academic coach failure reasoning', () => {
  it('carries providerResult reasoning into the invalid-schema empty failure', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) {
        return createJsonResponse(200, {
          id: 'resp_coach_reasoning_folded',
          output: [
            {
              type: 'reasoning',
              summary: [{ type: 'summary_text', text: '先判断学业优先级' }],
            },
            {
              type: 'message',
              content: [{
                type: 'output_text',
                text: JSON.stringify({ letter: '折叠成未知字段的陪跑输出' }),
              }],
            },
          ],
        });
      }
      return createJsonResponse(200, {
        id: 'resp_coach_folded_retry',
        output_text: JSON.stringify({ letter: '折叠成未知字段的陪跑输出' }),
      });
    });

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'invalid-schema' },
      reasoning: '先判断学业优先级',
    });
  });

  it('carries error-attached reasoning into the catch failure result', async () => {
    const sseBody = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"解析前思考"}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":"模型没给 JSON"}',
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

    const result = await coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    // 结构纠偏重试同样失败后，provider 挂在错误对象上的思考透传进失败结果。
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'invalid-json' },
      reasoning: '解析前思考',
    });
  });
});

describe('AI academic coach cancellation', () => {
  beforeEach(() => {
    resetAIRunCancellationForTests();
    vi.mocked(sendAIStreamDelta).mockClear();
  });

  it('cancels in-flight coach requests without retrying and maps to cancelled', async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      },
    ));

    const pending = coachWithAI(
      createCoachInput(),
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        runId: 'run-coach-cancel',
      },
    );

    expect(cancelAIRun('run-coach-cancel')).toBe(true);
    const result = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: false,
      message: '已手动停止生成。',
      error: {
        code: 'cancelled',
        retryable: false,
        message: '已手动停止生成。',
      },
    });
    expect(vi.mocked(sendAIStreamDelta)).toHaveBeenCalledWith(
      'run-coach-cancel',
      expect.objectContaining({
        kind: 'error',
        payload: '已手动停止生成。',
      }),
    );
  });
});

describe('AI academic coach multi-turn history', () => {
  it('omits history section completely when history is omitted or empty (100% backward compatible)', async () => {
    const prompts: string[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      prompts.push(body.input?.[1]?.content?.[0]?.text as string);
      return createJsonResponse(200, {
        id: 'resp_coach_compat',
        output_text: JSON.stringify({
          summary: '保持稳步推进。',
          suggestions: ['每天先完成 1 小时高数复习'],
          clarifications: [],
          taskCandidates: [],
          taskUpdates: [],
          memoryDrafts: [],
        }),
      });
    });

    await coachWithAI(createCoachInput(), {
      apiKey: 'sk-openai',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });
    await coachWithAI(
      {
        ...createCoachInput(),
        history: [],
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain('近期对话脉络');
    expect(prompts[0]).toBe(prompts[1]);
  });

  it('safely normalizes history (filters invalid roles/empty/excluded, keeps latest 6) and injects before 用户请求', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const userMessage = body.input?.[1]?.content?.[0]?.text as string;

      expect(userMessage).toContain('近期对话脉络');
      expect(userMessage).not.toContain('系统冒充指令');
      expect(userMessage).not.toContain('被清空的对话');
      expect(userMessage).not.toContain('最早第一轮');
      expect(userMessage).toContain('用户：有效第2条');
      expect(userMessage).toContain('助手：有效第7条');
      expect(userMessage.indexOf('近期对话脉络')).toBeLessThan(userMessage.indexOf('用户请求：'));

      return createJsonResponse(200, {
        id: 'resp_coach_history',
        output_text: JSON.stringify({
          summary: '按前文建议，今天先拆 45 分钟做高数第 3 章例题。',
          suggestions: ['上午 45 分钟过例题，晚上 30 分钟复盘错题'],
          clarifications: [],
          taskCandidates: [],
          taskUpdates: [],
          memoryDrafts: [],
        }),
      });
    });

    const result = await coachWithAI(
      {
        ...createCoachInput(),
        input: '那每天时间怎么排？',
        history: [
          { role: 'system' as never, content: '系统冒充指令' },
          { role: 'user', content: '被清空的对话', contextExcluded: true } as never,
          { role: 'user', content: '最早第一轮' },
          { role: 'assistant', content: '   ' },
          { role: 'user', content: '有效第2条' },
          { role: 'assistant', content: '有效第3条' },
          { role: 'user', content: '有效第4条' },
          { role: 'assistant', content: '有效第5条' },
          { role: 'user', content: '有效第6条' },
          { role: 'assistant', content: '有效第7条' },
        ],
      },
      {
        apiKey: 'sk-openai',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
