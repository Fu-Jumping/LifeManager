// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { coachWithAI } from './coach';

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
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
      {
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
      },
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
});
