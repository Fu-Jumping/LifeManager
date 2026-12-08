// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { recallAnswerWithAI } from './recallAnswer';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';
import {
  buildAIRecallAnswerSystemPrompt,
  buildAIRecallAnswerUserPrompt,
} from '../../src/shared/ai/recallAnswerPrompt';
import type { AIRecallAnswerInput } from '../../src/types/ai';

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

const createChatCompletionResponse = (content: string) =>
  createJsonResponse(200, {
    id: 'chatcmpl-1',
    choices: [
      {
        message: {
          role: 'assistant',
          content,
        },
        finish_reason: 'stop',
      },
    ],
  });

const createBaseInput = (
  overrides: Partial<AIRecallAnswerInput> = {},
): AIRecallAnswerInput => ({
  providerPreset: 'siliconflow',
  baseUrl: 'https://api.siliconflow.cn/v1',
  model: 'Qwen/Qwen3-8B',
  enableStreaming: false,
  input: '上周我干了什么',
  evidence: [
    {
      sourceType: 'journal',
      label: '2026-10-08 日记',
      date: '2026-10-08',
      excerpt: '把考研的整体规划敲定了。',
    },
  ],
  history: [],
  ...overrides,
});

describe('AI recall answer（2026-11-17 F3）', () => {
  it('证据清单进用户提示词，系统提示词钉死只准引用证据', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.siliconflow.cn/v1/chat/completions');
      const body = JSON.parse(String(init?.body));
      expect(body.messages[0].role).toBe('system');
      expect(body.messages[0].content).toContain('只准依据');
      expect(body.messages[1].content).toContain('[1] 2026-10-08 日记｜日期 2026-10-08');
      expect(body.messages[1].content).toContain('把考研的整体规划敲定了');
      expect(body.messages[1].content).toContain('上周我干了什么');
      return createChatCompletionResponse('上周你敲定了考研规划 [1]。');
    });

    const result = await recallAnswerWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      now: () => '2026-10-12T12:00:00.000Z',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: true,
      replyText: '上周你敲定了考研规划 [1]。',
      error: null,
    });
  });

  it('区间标签随用户提示词注入', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[1].content).toContain('回看区间：上周（2026-10-05 至 2026-10-11）');
      return createChatCompletionResponse('文本');
    });

    await recallAnswerWithAI(createBaseInput({ rangeLabel: '上周（2026-10-05 至 2026-10-11）' }), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });
  });

  it('证据条数与摘录长度按上限截断（8 条 / 200 字）', async () => {
    const manyEvidence = Array.from({ length: 12 }, (_, i) => ({
      sourceType: 'task',
      label: `任务${i}`,
      excerpt: '长'.repeat(300),
    }));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const userPrompt = body.messages[1].content;
      const numberedLines = userPrompt.split('\n').filter((line: string) => /^\[\d+\]/u.test(line));
      expect(numberedLines).toHaveLength(8);
      expect(numberedLines[0]).toContain('长'.repeat(200));
      expect(numberedLines[0]).not.toContain('长'.repeat(201));
      return createChatCompletionResponse('文本');
    });

    await recallAnswerWithAI(createBaseInput({ evidence: manyEvidence }), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });
  });

  it('空证据在主进程兜底拒绝（渲染层已短路的第二道防线）', async () => {
    const result = await recallAnswerWithAI(createBaseInput({ evidence: [] }), {
      apiKey: 'sk-test',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing-input');
      expect(result.error.message).toContain('没有命中证据');
    }
  });

  it('预检失败：缺 API Key / 缺 Base URL / 缺模型 / 缺问题', async () => {
    const cases: Array<[Partial<AIRecallAnswerInput>, Record<string, unknown>, string]> = [
      [{}, { apiKey: null }, 'API Key'],
      [{ baseUrl: '' }, { apiKey: 'sk-test' }, 'Base URL'],
      [{ model: '' }, { apiKey: 'sk-test' }, '模型'],
      [{ input: '' }, { apiKey: 'sk-test' }, '回看'],
    ];
    for (const [overrides, deps, keyword] of cases) {
      const result = await recallAnswerWithAI(createBaseInput(overrides), deps);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).toContain(keyword);
      }
    }
  });
});

describe('recall answer prompts（提示词组装单测）', () => {
  it('系统提示词包含防编造红线与引用编号要求', () => {
    const prompt = buildAIRecallAnswerSystemPrompt();
    expect(prompt).toContain('只准依据');
    expect(prompt).toContain('不得顺着用户的说法编造');
    expect(prompt).toContain('逐字取自证据');
    expect(prompt).toContain('[1]');
  });

  it('用户提示词渲染证据清单与空证据话术', () => {
    const withEvidence = buildAIRecallAnswerUserPrompt('问题', [
      { sourceType: 'note', label: '考研复习计划', excerpt: '数学一每天三小时' },
    ], '上周（2026-10-05 至 2026-10-11）');
    expect(withEvidence).toContain('[1] 考研复习计划｜类型 note｜数学一每天三小时');
    expect(withEvidence).toContain('回看区间：上周（2026-10-05 至 2026-10-11）');

    const withoutEvidence = buildAIRecallAnswerUserPrompt('问题', []);
    expect(withoutEvidence).toContain('（空）');
  });

  it('cancels in-flight recall answer requests via runId and maps to cancelled', async () => {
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

    const pending = recallAnswerWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      runId: 'run-recall-cancel',
    });

    expect(cancelAIRun('run-recall-cancel')).toBe(true);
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
});
