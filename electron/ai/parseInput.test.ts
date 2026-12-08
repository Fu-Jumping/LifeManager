// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAIStreamDelta } from './streamBridge';
import { parseAIInput } from './parseInput';
import { ProviderValidationHttpError } from './providerRegistry';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';

// 流事件出口替换为可观测的 mock（渲染端订阅不在本文件测试范围）。
vi.mock('./streamBridge', () => ({ sendAIStreamDelta: vi.fn() }));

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

describe('parseAIInput capture phrase fallback', () => {
  const baseInput = {
    providerPreset: 'openai' as const,
    baseUrl: 'https://api.openai.com/v1/',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    input: '以后每隔一天给工位的多肉浇一次水，午饭两碗米饭花了二十三块五',
    context: {
      currentDate: '2026-10-12',
      timezone: 'Asia/Shanghai',
      weekStartDate: '2026-10-12',
      weekEndDate: '2026-10-18',
      dailyWaterGoal: 2000,
    },
  };

  const registry = createRegistry({
    parseInput: vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [
          { title: '给工位的多肉浇水', planDate: '明天', isDailyPlan: false },
        ],
        taskUpdates: [],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [
          { date: '2026-10-12', mealType: 'lunch', name: '米饭' },
        ],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
    })),
  });

  // 2026-11-10 G3 收敛兜底：模型漏填 recurringPhrase/quantityText/cost 时，
  // 本地从原文确定性提取并就近锚定挂载（真实链路三轮实证模型填写不稳定）。
  it('attaches recurring/quantity/cost deterministically when the model omits them', async () => {
    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-10-12T12:00:00.000Z',
      registry,
    });

    expect(result.parsed.tasks[0]).toMatchObject({
      title: '给工位的多肉浇水',
      recurringPhrase: '每隔一天',
      recurring: { frequency: 'daily', interval: 2 },
    });
    expect(result.parsed.dietCandidates[0]).toMatchObject({
      name: '米饭',
      quantityText: '两碗',
      cost: 23.5,
    });
  });

  it('never overwrites fields the model already filled', async () => {
    const filledRegistry = createRegistry({
      parseInput: vi.fn(async () => ({
        surface: 'responses' as const,
        message: '解析完成',
        rawResult: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            {
              title: '给工位的多肉浇水',
              planDate: '明天',
              isDailyPlan: false,
              recurringPhrase: '每三天',
              recurring: { frequency: 'daily', interval: 3 },
            },
          ],
          taskUpdates: [],
          dailySummaryDraft: null,
          weeklyReviewDraft: null,
          sleepCandidate: null,
          focusCandidates: [],
          dietCandidates: [
            { date: '2026-10-12', mealType: 'lunch', name: '米饭', cost: 12 },
          ],
          habitRecordCandidates: [],
          habitCandidates: [],
          waterCandidate: null,
          memoryDrafts: [],
          unclassifiedText: '',
        },
      })),
    });

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-10-12T12:00:00.000Z',
      registry: filledRegistry,
    });

    expect(result.parsed.tasks[0].recurring).toEqual({ frequency: 'daily', interval: 3 });
    expect(result.parsed.dietCandidates[0].cost).toBe(12);
  });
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
          appendText: '## 今日记录\n- 今天把统计页导出问题处理掉了。',
        },
      },
    });
  });

  it('keeps markdown daily summary drafts without rebuilding their structure', async () => {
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
              appendText: '## 今日记录\n- 完成统计导出  \n\n- 更新回归测试',
            },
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
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: '## 今日记录\n- 完成统计导出\n\n- 更新回归测试',
    });
  });

  it('keeps dailySummaryDraft.showInLibrary while formatting plain text into markdown', async () => {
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
              appendText: '今天完成统计导出和任务回归。',
              showInLibrary: false,
            },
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
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: '## 今日记录\n- 今天完成统计导出和任务回归。',
      showInLibrary: false,
    });
  });

  it('forces non-streaming when enableStreaming is set but no runId subscriber exists', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        enableStreaming: false,
      }),
    );
    expect(vi.mocked(sendAIStreamDelta)).not.toHaveBeenCalled();
  });

  it('keeps streaming on when enableStreaming is set and a runId subscriber exists', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        runId: 'run-stream',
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

    const request = parseInputMock.mock.calls[0]?.[0];

    expect(request).toEqual(expect.objectContaining({
      systemPrompt: expect.any(String),
    }));
    expect(request?.systemPrompt).toContain('focusCandidates');
    expect(request?.systemPrompt).toContain('habitRecordCandidates');
    expect(request?.systemPrompt).toContain('habitCandidates');
    expect(request?.systemPrompt).toContain('一段输入可以同时产出');
    expect(request?.systemPrompt).toContain('优先生成 dailySummaryDraft');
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
        appendText: '## 今日记录\n- 今天推进一般，但还是有进展。',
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

  it('keeps tasks, daily summary, and focus/habit candidates together from one payload', async () => {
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
          // R35 组合语义：候选标题无日期词时以原始用户输入为锚点；
          // 输入「今天…」解析为活跃日期（非明天），不再保留模型给的 isDailyPlan。
          isDailyPlan: false,
        },
      ],
      dailySummaryDraft: {
        appendText: '## 今日记录\n- 今天已经把导师沟通和统计页问题一起收口。',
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

  it('backfills explicit daily-summary and tomorrow-task sections when the provider only extracts today tasks', async () => {
    const sectionedInput = [
      '【学习情况】',
      '继续看形式化方法，似乎真学了才发现没有那么难，推进 Lifemanager 的迭代得加速了，争取尽早又用回这个软件',
      '[今日生活】',
      '·上午把百合和几盆花都种了过去',
      '【今日计划】',
      '形式化方法看尽可能多并开始解决作业题',
      '用掉剩下的即梦积分',
      '【明日计划】',
      '将选修课微电影的所有视频源素材上传网盘备份',
      '上午看完所有形式化方法笔记',
      '下午写完形式化方法最后一次作业',
      '白天整理完所有数据库笔记',
    ].join('\n');

    const result = await parseAIInput(
      {
        ...baseInput,
        input: sectionedInput,
        context: {
          ...baseInput.context,
          currentDate: '2026-05-05',
          activeDate: '2026-05-05',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-05T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '瑙ｆ瀽瀹屾垚',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [
                {
                  title: '形式化方法看尽可能多并开始解决作业题',
                  isDailyPlan: false,
                },
                {
                  title: '用掉剩下的即梦积分',
                  isDailyPlan: false,
                },
              ],
              taskUpdates: [],
              dailySummaryDraft: null,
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
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('## 学习情况'),
    });
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('## 今日生活'),
    });
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('- 继续看形式化方法'),
    });
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('- 上午把百合和几盆花都种了过去'),
    });
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('继续看形式化方法'),
    });
    expect(result.parsed.dailySummaryDraft).toMatchObject({
      appendText: expect.stringContaining('把百合和几盆花都种了过去'),
    });
    expect(result.parsed.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: '形式化方法看尽可能多并开始解决作业题',
        isDailyPlan: false,
        planDate: '2026-05-05',
      }),
      expect.objectContaining({
        title: '用掉剩下的即梦积分',
        isDailyPlan: false,
        planDate: '2026-05-05',
      }),
      expect.objectContaining({
        title: '将选修课微电影的所有视频源素材上传网盘备份',
        isDailyPlan: true,
        planDate: '2026-05-06',
      }),
      expect.objectContaining({
        title: '上午看完所有形式化方法笔记',
        isDailyPlan: true,
        planDate: '2026-05-06',
      }),
      expect.objectContaining({
        title: '下午写完形式化方法最后一次作业',
        isDailyPlan: true,
        planDate: '2026-05-06',
      }),
      expect.objectContaining({
        title: '白天整理完所有数据库笔记',
        isDailyPlan: true,
        planDate: '2026-05-06',
      }),
    ]));
  });

  it('adds explicit section guidance to the prompt for learning-life-today-tomorrow inputs', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '瑙ｆ瀽瀹屾垚',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        input: [
          '【学习情况】',
          '继续看形式化方法',
          '【今日生活】',
          '上午种花',
          '【今日计划】',
          '解决作业题',
          '【明日计划】',
          '整理数据库笔记',
        ].join('\n'),
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-05T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('显式分段标题'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('明日计划'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('不要漏掉任何一个显式分段'),
    }));
  });

  it('asks the model to split today and tomorrow plan anchors into different planDate values even without explicit section titles', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        input: '今天把形式化方法作业推进一部分，明天整理数据库笔记并联系导师。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-05',
          activeDate: '2026-05-05',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-05T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('当输入包含“今天的计划”“明天的计划”或“今天…明天…”这类时间锚点时'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('即使没有显式分段标题，也要拆成不同 planDate 的任务候选'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('如果同一段纯文本里同时出现今天和明天的计划时间锚点'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('今天对应 activeDate/currentDate，明天对应下一天'),
    }));
  });

  it('adds broader relative date guidance to the parse prompts', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        input: '后天提交实验，下周三找导师，5月12日交作业。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-08',
          activeDate: '2026-05-08',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-08T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('后天'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('下周'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('5月12日'),
    }));
  });

  it('resolves relative and explicit task dates after provider parsing', async () => {
    const result = await parseAIInput(
      {
        ...baseInput,
        input: '今天整理数据库笔记，明天联系导师，后天提交实验，三天后复盘，下周三找导师，下下周一开组会，5月12日交作业。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-08',
          activeDate: '2026-05-08',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-08T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '解析完成',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [
                { title: '今天整理数据库笔记', isDailyPlan: false },
                { title: '明天联系导师', isDailyPlan: false },
                { title: '后天提交实验', isDailyPlan: false },
                { title: '三天后复盘', isDailyPlan: false },
                { title: '下周三找导师', isDailyPlan: false },
                { title: '下下周一开组会', isDailyPlan: false },
                { title: '5月12日交作业', isDailyPlan: false },
              ],
              taskUpdates: [],
              dailySummaryDraft: null,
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
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: '今天整理数据库笔记', planDate: '2026-05-08' }),
      expect.objectContaining({ title: '明天联系导师', planDate: '2026-05-09' }),
      expect.objectContaining({ title: '后天提交实验', planDate: '2026-05-10' }),
      expect.objectContaining({ title: '三天后复盘', planDate: '2026-05-11' }),
      expect.objectContaining({ title: '下周三找导师', planDate: '2026-05-13' }),
      expect.objectContaining({ title: '下下周一开组会', planDate: '2026-05-18' }),
      expect.objectContaining({ title: '5月12日交作业', planDate: '2026-05-12' }),
    ]));
  });

  it('resolves candidate date attributes from planDate text and wellness blocks using the active date anchor', async () => {
    const result = await parseAIInput(
      {
        ...baseInput,
        input: '明天补专注，后天补睡眠，5月12日补饮食。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-08',
          activeDate: '2026-05-08',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-08T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '解析完成',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [
                {
                  title: '联系导师确认时间',
                  isDailyPlan: false,
                  planDate: '下周三',
                },
              ],
              taskUpdates: [
                {
                  targetHint: '数据库作业',
                  planDate: '后天',
                },
              ],
              dailySummaryDraft: null,
              weeklyReviewDraft: null,
              sleepCandidate: {
                date: '今天',
                bedtime: '23:30',
                wakeTime: '07:00',
              },
              focusCandidates: [
                {
                  date: '明天',
                  duration: 45,
                },
              ],
              dietCandidates: [
                {
                  name: '鸡胸肉沙拉',
                  date: '5月12日',
                },
              ],
              habitRecordCandidates: [
                {
                  habitTargetHint: '晚间复盘',
                  value: 1,
                  date: '12号',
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
                  initialRecord: {
                    value: 15,
                    date: '后天',
                  },
                },
              ],
              waterCandidate: {
                date: '5-12',
                intakes: [
                  {
                    amount: 300,
                    time: '08:00',
                  },
                ],
              },
              memoryDrafts: [],
              unclassifiedText: '',
            },
          })),
        }),
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: '联系导师确认时间',
        // R35 组合语义：候选标题无日期词时，原始用户输入中的显式日期（5月12日）
        // 优先于候选 planDate 相对词（下周三）——原文锚点比候选自算日期更可信。
        planDate: '2026-05-12',
      }),
    ]));
    expect(result.parsed.taskUpdates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        targetHint: '数据库作业',
        // R35 组合语义：更新候选标题侧无日期词时，原始用户输入的显式日期
        // （5月12日）优先于候选 planDate 相对词（后天）。
        planDate: '2026-05-12',
      }),
    ]));
    expect(result.parsed.sleepCandidate).toMatchObject({
      date: '2026-05-08',
    });
    expect(result.parsed.focusCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        date: '2026-05-09',
      }),
    ]));
    expect(result.parsed.dietCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        date: '2026-05-12',
      }),
    ]));
    expect(result.parsed.habitRecordCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        date: '2026-05-12',
      }),
    ]));
    expect(result.parsed.habitCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        initialRecord: expect.objectContaining({
          date: '2026-05-10',
        }),
      }),
    ]));
    expect(result.parsed.waterCandidate).toMatchObject({
      date: '2026-05-12',
    });
  });

  it('normalizes a dateless-title candidate to the raw user text weekday anchor (R35)', async () => {
    // R35 实测形状端到端：候选 title 无日期词 + 模型自算错误 ISO planDate，
    // 原始用户输入含裸「周五」→ 经 parseInput 调用点透传归一化为文本锚点日期。
    const result = await parseAIInput(
      {
        ...baseInput,
        input: '周五下午4点交实验报告',
        context: {
          ...baseInput.context,
          currentDate: '2026-10-12',
          activeDate: '2026-10-12',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-10-12T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '解析完成',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [
                {
                  title: '交实验报告',
                  isDailyPlan: false,
                  planDate: '2026-10-23',
                },
              ],
              taskUpdates: [],
              dailySummaryDraft: null,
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
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: '交实验报告',
        planDate: '2026-10-16',
      }),
    ]));
  });

  it('resolves past wellness candidate date phrases against the active date anchor', async () => {
    const result = await parseAIInput(
      {
        ...baseInput,
        input: '昨天补饮食，前天补睡眠，昨晚补饮水。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-08',
          activeDate: '2026-05-08',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-08T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '解析完成',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [],
              taskUpdates: [],
              dailySummaryDraft: null,
              weeklyReviewDraft: null,
              sleepCandidate: {
                date: '前天',
                bedtime: '23:30',
                wakeTime: '07:00',
              },
              focusCandidates: [],
              dietCandidates: [
                {
                  name: '鸡胸肉沙拉',
                  date: '昨天',
                },
              ],
              habitRecordCandidates: [],
              habitCandidates: [],
              waterCandidate: {
                date: '昨晚',
                intakes: [
                  {
                    amount: 300,
                  },
                ],
              },
              memoryDrafts: [],
              unclassifiedText: '',
            },
          })),
        }),
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.sleepCandidate).toMatchObject({
      date: '2026-05-06',
    });
    expect(result.parsed.dietCandidates).toEqual([
      expect.objectContaining({
        date: '2026-05-07',
      }),
    ]);
    expect(result.parsed.waterCandidate).toMatchObject({
      date: '2026-05-07',
    });
  });

  it('overrides default today or tomorrow plan dates when the text contains a later explicit date', async () => {
    const result = await parseAIInput(
      {
        ...baseInput,
        input: '后天提交实验，把数据库作业改到下周三。',
        context: {
          ...baseInput.context,
          currentDate: '2026-05-08',
          activeDate: '2026-05-08',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-05-08T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses',
            message: '解析完成',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [
                {
                  title: '后天提交实验',
                  isDailyPlan: false,
                  planDate: '2026-05-08',
                },
              ],
              taskUpdates: [
                {
                  targetHint: '数据库作业',
                  description: '改到下周三',
                  planDate: '2026-05-09',
                },
              ],
              dailySummaryDraft: null,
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
      },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: '后天提交实验',
        planDate: '2026-05-10',
      }),
    ]));
    expect(result.parsed.taskUpdates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        targetHint: '数据库作业',
        planDate: '2026-05-13',
      }),
    ]));
  });

  it('adds current structured daily-summary field guidance to the parse prompts', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
      now: () => '2026-05-07T12:00:00.000Z',
      registry: createRegistry({
        parseInput: parseInputMock,
      }),
    });

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('dailySummaryDraft.showInLibrary'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('dailySummaryDraft.appendText 优先使用 Markdown'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('## 学习情况'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('sleepCandidate may include quality (1-5), tags, sleepLatencyMinutes, nightAwakenings, wakeEnergy, and naps'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('dietCandidates should align with the new diet module'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('Use only the six current diet feeling values'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('睡眠和饮食细节优先进入对应候选，而不是只压进 dailySummaryDraft'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('itemsText only as a backward-compatible fallback'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('安全混合输出'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      systemPrompt: expect.stringContaining('不要因为某条候选字段不完整就丢掉其他候选'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('Current structured coverage reminders:'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('字段精细度要求'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('任务、任务更新、项目进度、总结、周回顾、睡眠、专注、饮食、习惯、饮水和记忆候选'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('dailySummaryDraft.showInLibrary'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('dailySummaryDraft.appendText 优先整理为 markdown'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('睡眠细节优先进入 sleepCandidate'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('饮食细节优先进入 dietCandidates'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('无法确认的字段留空并通过 clarifications 或 clarificationQuestions 追问'),
    }));
    const parseRequest = parseInputMock.mock.calls[0]?.[0] as { userPrompt?: string } | undefined;
    expect(parseRequest?.userPrompt ?? '').not.toContain('08:00 / 12:00 / 17:00');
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

  it('keeps valid candidates and warns when normalization drops invalid siblings', async () => {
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
            dailySummaryDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
            dietCandidates: [
              {
                name: '鸡胸肉沙拉',
                mealType: '午餐',
              },
              {
                mealType: '晚餐',
              },
            ],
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
    expect(result.parsed.dietCandidates).toEqual([
      expect.objectContaining({
        name: '鸡胸肉沙拉',
        mealType: 'lunch',
      }),
    ]);
    expect(result.warnings).toContain('已忽略 1 条不完整或无效的 AI 候选。');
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

  it('normalizes timeout-like adapter errors into the stable timeout parse result', async () => {
    const timeoutError = new Error('The operation was aborted due to timeout');
    timeoutError.name = 'TimeoutError';

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({
        parseInput: vi.fn(async () => {
          throw timeoutError;
        }),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.message).toBe('解析失败');
    expect(result.error).toMatchObject({
      code: 'timeout',
      retryable: true,
      message: '解析超时',
    });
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

  it('retries once without streaming when the first streaming parse returns invalid JSON', async () => {
    const parseInputMock = vi.fn()
      .mockRejectedValueOnce(new Error('invalid-json'))
      .mockResolvedValueOnce({
        surface: 'responses' as const,
        message: '解析完成',
        rawResult: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            {
              title: '处理长文本解析',
              isDailyPlan: false,
            },
          ],
          taskUpdates: [],
          dailySummaryDraft: null,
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
      });

    const result = await parseAIInput(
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
        runId: 'run-stream-retry',
      },
    );

    expect(parseInputMock).toHaveBeenCalledTimes(2);
    expect(parseInputMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        enableStreaming: true,
      }),
    );
    expect(parseInputMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        enableStreaming: false,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.parsed.tasks).toEqual([
      expect.objectContaining({
        title: '处理长文本解析',
      }),
    ]);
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

  it('uses a longer timeout budget for official chat-primary providers', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'chat-completions' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-v4-pro',
      },
      {
        apiKey: 'sk-deepseek',
        now: () => '2026-05-05T12:00:00.000Z',
        registry: createRegistry({
          parseInput: parseInputMock,
        }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      timeoutMs: 45_000,
    }));
  });
});

describe('parseAIInput structure retry', () => {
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

  it('retries once with a structure note when the non-streaming parse fails on invalid JSON', async () => {
    const parseInputMock = vi.fn()
      .mockRejectedValueOnce(
        new ProviderValidationHttpError(200, 'Provider returned invalid JSON content', 'responses'),
      )
      .mockResolvedValueOnce({
        surface: 'responses' as const,
        message: '解析完成',
        rawResult: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            {
              title: '记录一条任务',
              isDailyPlan: false,
            },
          ],
          taskUpdates: [],
          dailySummaryDraft: null,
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
      });

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({ parseInput: parseInputMock as never }),
    });

    expect(parseInputMock).toHaveBeenCalledTimes(2);
    expect(parseInputMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        enableStreaming: false,
        userPrompt: expect.stringContaining('上一次输出没有符合要求的 JSON 结构'),
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.parsed.tasks[0]).toMatchObject({ title: '记录一条任务' });
  });

  it('reports the structure failure honestly when the retry also fails', async () => {
    const parseInputMock = vi.fn(async () => {
      throw new ProviderValidationHttpError(200, 'Provider returned invalid JSON content', 'responses');
    });

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({ parseInput: parseInputMock as never }),
    });

    expect(parseInputMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({ code: 'invalid-json' });
  });

  it('carries error-attached reasoning into the failure result when the retry ladder is exhausted', async () => {
    const reasoningError = new ProviderValidationHttpError(
      200,
      'Provider returned invalid JSON content',
      'responses',
    );
    (reasoningError as { reasoning?: string }).reasoning = '解析前的思考';
    const parseInputMock = vi.fn(async () => {
      throw reasoningError;
    });

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({ parseInput: parseInputMock as never }),
    });

    expect(parseInputMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({ code: 'invalid-json' });
    expect(result.reasoning).toBe('解析前的思考');
  });
});

// 重试换新请求前先发 reset 清空渲染端已累积的正文/思考，再发本次尝试的状态文案。
describe('parseAIInput stream reset events', () => {
  const baseInput = {
    providerPreset: 'openai' as const,
    baseUrl: ' https://api.openai.com/v1/ ',
    model: ' gpt-4.1-mini ',
    enableStreaming: true,
    input: '今天把统计页导出问题处理掉，顺便写进今日总结',
    context: {
      currentDate: '2026-04-17',
      timezone: 'Asia/Shanghai',
      weekStartDate: '2026-04-13',
      weekEndDate: '2026-04-19',
      dailyWaterGoal: 2000,
    },
  };

  beforeEach(() => {
    vi.mocked(sendAIStreamDelta).mockClear();
  });

  it('emits a reset event before each retry status across the retry ladder', async () => {
    const parseInputMock = vi.fn()
      .mockRejectedValueOnce(new Error('invalid-json'))
      .mockRejectedValueOnce(
        new ProviderValidationHttpError(200, 'Provider returned invalid JSON content', 'responses'),
      )
      .mockResolvedValueOnce({
        surface: 'responses' as const,
        message: '解析完成',
        rawResult: {
          clarifications: [],
          clarificationQuestions: [],
          tasks: [
            { title: '第三次尝试成功', isDailyPlan: false },
          ],
          taskUpdates: [],
          dailySummaryDraft: null,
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
      });

    const result = await parseAIInput(baseInput, {
      apiKey: 'sk-openai',
      now: () => '2026-04-17T12:00:00.000Z',
      registry: createRegistry({ parseInput: parseInputMock as never }),
      runId: 'run-reset',
    });

    expect(result.ok).toBe(true);
    expect(parseInputMock).toHaveBeenCalledTimes(3);
    const events = vi.mocked(sendAIStreamDelta).mock.calls.filter(
      ([runId]) => runId === 'run-reset',
    );
    expect(events.map(([, input]) => input.kind)).toEqual(['reset', 'status', 'reset', 'status']);
    expect(events.map(([, input]) => input.payload)).toEqual([
      '',
      '流式解析失败，正在改用整段重试…',
      '',
      '第 2 次结构纠偏重试中…',
    ]);
  });

  it('emits no events when no runId subscriber exists even during retries', async () => {
    const parseInputMock = vi.fn(async () => {
      throw new ProviderValidationHttpError(200, 'Provider returned invalid JSON content', 'responses');
    });

    const result = await parseAIInput(
      {
        ...baseInput,
        enableStreaming: false,
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T12:00:00.000Z',
        registry: createRegistry({ parseInput: parseInputMock as never }),
      },
    );

    expect(result.ok).toBe(false);
    expect(parseInputMock).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendAIStreamDelta)).not.toHaveBeenCalled();
  });
});

describe('parseAIInput reasoning capture', () => {
  it('carries provider reasoning into the success result', async () => {
    const result = await parseAIInput(
      {
        providerPreset: 'openai' as const,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        input: '今天专注了两小时',
        context: {
          currentDate: '2026-04-17',
          timezone: 'Asia/Shanghai',
          weekStartDate: '2026-04-13',
          weekEndDate: '2026-04-19',
          dailyWaterGoal: 2000,
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T12:00:00.000Z',
        registry: createRegistry({
          parseInput: vi.fn(async () => ({
            surface: 'responses' as const,
            message: '解析完成',
            reasoning: '  先识别专注时长  ',
            rawResult: {
              clarifications: [],
              clarificationQuestions: [],
              tasks: [],
              taskUpdates: [],
              dailySummaryDraft: null,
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
      },
    );

    expect(result).toMatchObject({
      ok: true,
      reasoning: '先识别专注时长',
    });
  });
});

// MT02（v3 批次2）：chatHistory 经 parseAIInput 进入 user prompt 近期对话块。
describe('parseAIInput chat-history wiring', () => {
  it('renders recent conversation into the user prompt when chatHistory is provided', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        input: '把其中截止最晚的那个推到下周一',
        chatHistory: [
          { role: 'user', content: '这周还有哪些没完成？' },
          { role: 'assistant', content: '本周未完成：英语听力练习（10-16）、班会（10-13）。' },
        ],
        context: {
          currentDate: '2026-10-12',
          timezone: 'Asia/Shanghai',
          activeDate: '2026-10-12',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-10-12T12:00:00.000Z',
        registry: createRegistry({ parseInput: parseInputMock }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('近期对话'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('助手：本周未完成：英语听力练习（10-16）、班会（10-13）。'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('禁止原样照抄指代词'),
    }));
  });
});

// P4-S3：会话级候选池随载荷透传，渲染「上一轮未确认候选」块。
describe('parseAIInput recent-candidates wiring', () => {
  it('renders the pending-candidate block when recentCandidates are provided', async () => {
    const parseInputMock = vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: null,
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
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        input: '改到十点半',
        recentCandidates: [{
          kind: 'tasks',
          index: 0,
          payload: { title: '组会', planDate: '2026-05-26', startTime: '09:00', isDailyPlan: false },
          summary: '新建任务「组会」，planDate=2026-05-26，startTime=09:00',
          createdAt: '2026-05-24T09:00:00.000Z',
        }],
        context: {
          currentDate: '2026-10-12',
          timezone: 'Asia/Shanghai',
          activeDate: '2026-10-12',
        },
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-10-12T12:00:00.000Z',
        registry: createRegistry({ parseInput: parseInputMock }),
      },
    );

    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('上一轮未确认候选'),
    }));
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      userPrompt: expect.stringContaining('新建任务「组会」，planDate=2026-05-26'),
    }));
  });
});

// 2.1.34 观察处理③：空日记草稿噪音守卫主进程流两态。任务类输入附带的空
// visibility-only 草稿被确定性置空；含日记意图词的输入原样保留（2.1.11）。
describe('parseAIInput empty journal draft guard (2.1.34)', () => {
  const baseInput = {
    providerPreset: 'openai' as const,
    baseUrl: 'https://api.openai.com/v1/',
    model: 'gpt-4.1-mini',
    enableStreaming: false,
    context: {
      currentDate: '2026-10-12',
      timezone: 'Asia/Shanghai',
      weekStartDate: '2026-10-12',
      weekEndDate: '2026-10-18',
      dailyWaterGoal: 2000,
    },
  };

  const registryWithDraft = (draft: unknown) => createRegistry({
    parseInput: vi.fn(async () => ({
      surface: 'responses' as const,
      message: '解析完成',
      rawResult: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [
          { title: '把中期报告初稿发给导师', isDailyPlan: false },
        ],
        taskUpdates: [],
        dailySummaryDraft: draft,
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
  });

  it('strips the spurious empty visibility-only draft on task-only input', async () => {
    const result = await parseAIInput(
      { ...baseInput, input: '周五之前要把中期报告初稿发给导师，帮我记一下' },
      { apiKey: 'sk-openai', now: () => '2026-10-12T12:00:00.000Z', registry: registryWithDraft({ appendText: '', showInLibrary: false }) },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.dailySummaryDraft).toBeNull();
    expect(result.parsed.tasks[0]?.title).toBe('把中期报告初稿发给导师');
  });

  it('keeps the visibility-only draft when the input mentions journal intent', async () => {
    const result = await parseAIInput(
      { ...baseInput, input: '今天的日记先隐藏掉' },
      { apiKey: 'sk-openai', now: () => '2026-10-12T12:00:00.000Z', registry: registryWithDraft({ appendText: '', showInLibrary: false }) },
    );

    expect(result.ok).toBe(true);
    expect(result.parsed.dailySummaryDraft).toMatchObject({ appendText: '', showInLibrary: false });
  });
});

describe('parseAIInput cancellation', () => {
  beforeEach(() => {
    resetAIRunCancellationForTests();
    vi.mocked(sendAIStreamDelta).mockClear();
  });

  it('aborts in-flight requests, skips retries, and maps to cancelled error code', async () => {
    const parseInputMock = vi.fn((request: { signal?: AbortSignal }) => new Promise<never>(
      (_resolve, reject) => {
        request.signal?.addEventListener('abort', () => {
          const abortErr = new Error('aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      },
    ));

    const pending = parseAIInput(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        model: 'gpt-4.1-mini',
        enableStreaming: true,
        input: '帮我记一下任务',
        context: {
          currentDate: '2026-10-12',
          timezone: 'Asia/Shanghai',
        },
      },
      {
        apiKey: 'sk-openai',
        registry: createRegistry({ parseInput: parseInputMock }),
        runId: 'run-parse-cancel-1',
      },
    );

    expect(cancelAIRun('run-parse-cancel-1')).toBe(true);
    const result = await pending;

    expect(parseInputMock).toHaveBeenCalledTimes(1);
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
      'run-parse-cancel-1',
      expect.objectContaining({
        kind: 'error',
        payload: '已手动停止生成。',
      }),
    );
  });

  it('short-circuits immediately when runId was cancelled before request arrival (tombstone)', async () => {
    const parseInputMock = vi.fn();
    cancelAIRun('run-parse-tombstone');

    const result = await parseAIInput(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1/',
        model: 'gpt-4.1-mini',
        enableStreaming: false,
        input: '帮我记一下任务',
        context: {
          currentDate: '2026-10-12',
          timezone: 'Asia/Shanghai',
        },
      },
      {
        apiKey: 'sk-openai',
        registry: createRegistry({ parseInput: parseInputMock }),
        runId: 'run-parse-tombstone',
      },
    );

    expect(parseInputMock).not.toHaveBeenCalled();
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
