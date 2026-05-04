// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { parseAIInput } from './parseInput';

const createRegistry = (adapterOverrides: Partial<{
  parseInput: (request: unknown) => Promise<{
    surface: 'responses' | 'chat-completions';
    message: string;
    rawResult: unknown;
  }>;
}> = {}) => ({
  get: () => ({
    kind: 'openai-compatible' as const,
    validateConnection: vi.fn(),
    parseInput: adapterOverrides.parseInput ?? vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [
          {
            title: '处理统计导出问题',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
        taskUpdates: [],
        dailySummaryDraft: {
          appendText: '今天把统计页导出问题处理掉了。',
        },
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    })),
  }),
});

describe('parseAIInput', () => {
  const baseInput = {
    providerPreset: 'openai' as const,
    baseUrl: ' https://api.openai.com/v1/ ',
    model: ' gpt-4.1-mini ',
    enableStreaming: false,
    input: '今天把统计页导出问题处理掉，顺便写进今日总结',
    context: {
      currentDate: '2026-04-17',
      timezone: 'Asia/Shanghai',
      weekStartDate: '2026-04-13',
      weekEndDate: '2026-04-19',
      dailyWaterGoal: 2000,
    },
  };

  it('returns normalized structured output from the provider adapter', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry(),
    });

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      surface: 'responses',
      message: '解析完成',
      error: null,
      parsed: {
        clarifications: [],
        tasks: [
          {
            title: '处理统计导出问题',
            scene: 'study',
            isDailyPlan: false,
          },
        ],
        dailySummaryDraft: {
          appendText: '今天把统计页导出问题处理掉了。',
        },
      },
    });
  });

  it('passes the streaming preference through to the provider adapter', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    }));

    await parseAIInput(
      {
        ...baseInput,
        enableStreaming: true,
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(
      expect.objectContaining({
        enableStreaming: true,
      }),
    );
  });

  it('injects activeDate, wellness digest, and diet-record parsing rules into prompts', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    }));

    await parseAIInput(
      {
        ...baseInput,
        context: {
          ...baseInput.context,
          currentPage: 'diet-record',
          sourceLabel: '饮食记录',
          activeDate: '2026-04-19',
          recentWellnessDigest: '近期睡眠趋势：平均睡眠时长 6h 20m；建议继续固定作息。',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('日期锚点(activeDate): 2026-04-19'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('近期健康摘要: 近期睡眠趋势：平均睡眠时长 6h 20m；建议继续固定作息。'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('饮食记录来源固定规则'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('未明确日期时，默认落到 activeDate'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('多次饮水聚合到一个 waterCandidate.intakes'),
    }));
  });

  it('asks the model to support mixed outputs plus focus and habit candidates in one pass', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    }));

    await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: parseInputMock,
      }),
    });

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('focusCandidates'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('habitRecordCandidates'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('habitCandidates'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('一段输入同时产出'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('优先生成 dailySummaryDraft'),
    }));
  });

  it('normalizes focus and habit candidates returned by the provider adapter', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: vi.fn(async () => ({
          surface: 'responses',
          message: '解析完成',
          rawResult: {
            clarifications: [],
            clarificationQuestions: [],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: {
              appendText: '今天推进一般，但还是有进展。',
            },
            tomorrowPlanDraft: {
              appendText: '明天先补高数。',
            },
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [
              {
                date: '2026-04-17',
                startTime: '14:00',
                endTime: '14:45',
                duration: 45,
                tag: '高数复习',
                taskTargetHint: '高数',
                selectedTaskId: 'task-1',
              },
            ],
            dietCandidates: [],
            habitRecordCandidates: [
              {
                habitTargetHint: '睡前复盘',
                selectedHabitId: 'habit-1',
                value: 1,
                note: '已完成',
              },
            ],
            habitCandidates: [
              {
                title: '晚间拉伸',
                type: 'time',
                goal: 15,
                unit: '分钟',
                frequency: {
                  type: 'daily',
                },
                timeOfDay: 'evening',
                initialRecord: {
                  date: '2026-04-17',
                  value: 15,
                },
              },
            ],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
        })),
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.parsed).toMatchObject({
      dailySummaryDraft: {
        appendText: '今天推进一般，但还是有进展。',
      },
      tomorrowPlanDraft: {
        appendText: '明天先补高数。',
      },
      focusCandidates: [
        {
          date: '2026-04-17',
          startTime: '14:00',
          endTime: '14:45',
          duration: 45,
          tag: '高数复习',
          taskTargetHint: '高数',
          selectedTaskId: 'task-1',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-1',
          value: 1,
          note: '已完成',
        },
      ],
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
        },
      ],
    });
  });

  it('keeps tasks, daily summary, tomorrow plan, and focus/habit candidates together from one payload', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: vi.fn(async () => ({
          surface: 'responses',
          message: '解析完成',
          rawResult: {
            clarifications: [],
            clarificationQuestions: [],
            tasks: [
              {
                title: '联系导师确认周会时间',
                scene: 'study',
                isDailyPlan: true,
              },
            ],
            taskUpdates: [],
            dailySummaryDraft: {
              appendText: '今天已经把导师沟通和统计页问题一起收口。',
            },
            tomorrowPlanDraft: {
              appendText: '明天先补高数，再整理周会纪要。',
            },
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [
              {
                date: '2026-04-17',
                startTime: '19:00',
                endTime: '19:45',
                duration: 45,
                tag: '高数复习',
              },
            ],
            dietCandidates: [],
            habitRecordCandidates: [
              {
                habitTargetHint: '睡前复盘',
                selectedHabitId: 'habit-1',
                value: 1,
              },
            ],
            habitCandidates: [
              {
                title: '晚间拉伸',
                type: 'time',
                goal: 15,
                unit: '分钟',
                frequency: {
                  type: 'daily',
                },
              },
            ],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
        })),
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.parsed).toMatchObject({
      tasks: [
        {
          title: '联系导师确认周会时间',
          scene: 'study',
          isDailyPlan: true,
        },
      ],
      dailySummaryDraft: {
        appendText: '今天已经把导师沟通和统计页问题一起收口。',
      },
      tomorrowPlanDraft: {
        appendText: '明天先补高数，再整理周会纪要。',
      },
      focusCandidates: [
        {
          date: '2026-04-17',
          startTime: '19:00',
          endTime: '19:45',
          duration: 45,
          tag: '高数复习',
        },
      ],
      habitRecordCandidates: [
        {
          habitTargetHint: '睡前复盘',
          selectedHabitId: 'habit-1',
          value: 1,
        },
      ],
      habitCandidates: [
        {
          title: '晚间拉伸',
          type: 'time',
          goal: 15,
          unit: '分钟',
        },
      ],
    });
  });

  it('asks the model to prefer structured clarification questions when ambiguity can be represented as options', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
        tomorrowPlanDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    }));

    await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: parseInputMock,
      }),
    });

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('clarificationQuestions'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('每轮最多产出 2 个澄清问题'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('每题 2 到 4 个选项'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('contextAppend'),
    }));
  });

  it('normalizes provider clarification questions into the structured parse payload', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: vi.fn(async () => ({
          surface: 'responses',
          message: '解析完成',
          rawResult: {
            clarifications: ['请确认这件事是安排在今天还是明天'],
            clarificationQuestions: [
              {
                id: 'schedule-day',
                question: '这件事要安排在今天还是明天？',
                selectionMode: 'single',
                options: [
                  {
                    id: 'today',
                    label: '今天',
                    contextAppend: '这件事安排在今天处理。',
                  },
                  {
                    id: 'tomorrow',
                    label: '明天',
                    contextAppend: '这件事安排在明天处理。',
                  },
                ],
              },
            ],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: null,
            tomorrowPlanDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
            dietCandidates: [],
            habitRecordCandidates: [],
            habitCandidates: [],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
        })),
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.parsed.clarificationQuestions).toEqual([
      {
        id: 'schedule-day',
        question: '这件事要安排在今天还是明天？',
        selectionMode: 'single',
        options: [
          {
            id: 'today',
            label: '今天',
            contextAppend: '这件事安排在今天处理。',
          },
          {
            id: 'tomorrow',
            label: '明天',
            contextAppend: '这件事安排在明天处理。',
          },
        ],
      },
    ]);
  });

  it('returns a stable preflight error when the API key is missing', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: '',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry(),
    });

    expect(result.ok).toBe(false);
    expect(result.message).toBe('解析失败');
    expect(result.error).toMatchObject({
      code: 'missing-api-key',
      retryable: false,
      message: '请先保存 API Key',
    });
    expect(result.parsed.tasks).toEqual([]);
  });

  it('normalizes invalid JSON responses into a stable parse error', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: vi.fn(async () => ({
          surface: 'responses',
          message: '解析完成',
          rawResult: '{not-json',
        })),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({
      code: 'invalid-json',
      retryable: false,
    });
    expect(result.parsed).toMatchObject({
      clarifications: [],
      clarificationQuestions: [],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: null,
            tomorrowPlanDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
      dietCandidates: [],
      habitRecordCandidates: [],
      habitCandidates: [],
      waterCandidate: null,
      memoryDrafts: [],
      unclassifiedText: '',
    });
  });

  it('downgrades readiness and emits a warning when parsing falls back to chat completions', async () => {
    const result = await parseAIInput(
      {
        ...baseInput,
        providerPreset: 'custom-openai-compatible',
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'chat-completions',
            message: '解析完成，但当前 endpoint 使用兼容回退链路',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [],
              taskUpdates: [],
              dailySummaryDraft: null,
              tomorrowPlanDraft: null,
              weeklyReviewDraft: null,
              sleepCandidate: null,
              focusCandidates: [],
              dietCandidates: [],
              habitRecordCandidates: [],
              habitCandidates: [],
              waterCandidate: null,
              memoryDrafts: [],
              unclassifiedText: '回退解析',
            },
          })),
        }),
      },
    );

    expect(result.ok).toBe(true);
    expect(result.readiness).toBe('yellow');
    expect(result.surface).toBe('chat-completions');
    expect(result.warnings).toContain('当前 provider 使用兼容回退链路，结构化稳定性较弱。');
  });
});
