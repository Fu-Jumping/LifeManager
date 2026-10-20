// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildReflectionSystemPrompt, buildReflectionUserPrompt } from './prompts';
import type { WeeklyReflectionPack } from '../../types/ai';

const createPack = (
  lastWeek: WeeklyReflectionPack['lastWeek'],
): WeeklyReflectionPack => ({
  weekStart: '2026-03-09',
  weekEnd: '2026-03-15',
  coverage: {
    task: 1,
    focus: 0,
    sleep: 0,
    diet: 0,
    water: 0,
    habit: 0,
    journal: 0,
  },
  derivedFrom: ['tasks'],
  taskSummary: '本周任务 3 项，完成 1 项，跳过 0 项，完成率 33%',
  focusSummary: '本周没有专注记录',
  sleepSummary: '暂无数据',
  dietSummary: '暂无数据',
  waterSummary: '暂无数据',
  habitSummary: '本周没有习惯打卡记录',
  journalMeta: { count: 0, entries: [] },
  memoryCardTitles: [],
  lastWeek,
});

describe('reflection letter prompts', () => {
  it('renders the last week audit lines into the user prompt', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack({
        letterId: 'letter-prev',
        actionTitle: '上周行动',
        actionStatus: 'confirmed',
        confirmedTaskId: 'task-42',
        taskStatus: 'open',
        audit: {
          total: 1,
          confirmedCount: 1,
          completedCount: 0,
          notDoneItems: ['上周行动'],
          aiUndoneItems: [],
        },
      }),
    );

    expect(prompt).toContain('对账：上周 1 条行动建议，确认 1 条，完成 0 条');
    expect(prompt).toContain('未完成：上周行动（还没有开始或已删除任务）');
    expect(prompt).not.toContain('已由用户撤销 AI 写入');
  });

  it('renders undone AI writes as user-initiated reverts', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack({
        letterId: 'letter-prev',
        actionTitle: '上周行动',
        actionStatus: 'confirmed',
        confirmedTaskId: 'task-42',
        taskStatus: 'missing',
        audit: {
          total: 1,
          confirmedCount: 1,
          completedCount: 0,
          notDoneItems: [],
          aiUndoneItems: ['上周行动'],
        },
      }),
    );

    expect(prompt).toContain('已由用户撤销 AI 写入：上周行动');
  });

  it('keeps the no-last-week fallback unchanged', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
    );

    expect(prompt).toContain('- 没有上周反思信');
    expect(prompt).not.toContain('对账：');
  });

  it('never includes the local AI operation digest in the outbound prompt', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
    );

    expect(prompt).not.toContain('AI 操作周记');
    expect(prompt).not.toContain('aiActionExecutions');
  });

  it('requires gentle non-blaming wording for the last week review comment', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('对账');
    expect(systemPrompt).toContain('不问责');
  });

  it('keeps the letter inside data and life-management scope with a safety red line', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('内容安全红线');
    expect(systemPrompt).toContain('数据之外');
    expect(systemPrompt).toContain('政治评论');
  });

  it('locks the per-observation structure to prevent folded single-string letters', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('结构硬约束');
    expect(systemPrompt).toContain('逐条观察对象组成的数组');
    expect(systemPrompt).toContain('禁止把整封信写进单个字符串字段');
    expect(systemPrompt).toContain('title 与 note');
  });

  it('declares the scope-limit rule for user-specified reflection ranges', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('范围限定');
    expect(systemPrompt).toContain('指定范围之外的维度一律不写');
  });

  it('allows strictness for scolding requests without humiliation or labels', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('严格请求分寸');
    expect(systemPrompt).toContain('不羞辱、不人身攻击');
    expect(systemPrompt).toContain('废物」「失败」「断签」');
    expect(systemPrompt).toContain('仍以 1 个可完成的小行动收尾');
  });

  it('renders the user request line only when a request is provided', () => {
    const withRequest = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
      '只复盘学习，别提吃饭睡觉',
    );
    const withoutRequest = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
    );

    expect(withRequest).toContain('用户本次要求：只复盘学习，别提吃饭睡觉');
    expect(withoutRequest).not.toContain('用户本次要求');
  });
});

describe('reflection user prompt data-side exclusions', () => {
  it('masks excluded diet/water domains instead of their real summaries (F13)', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      {
        ...createPack(null),
        excludedDomains: ['diet', 'water'],
        dietSummary: '早餐有记录 5 天；午餐有记录 4 天',
        waterSummary: '记录天数 5；达标 3 天；平均摄入量 1400 ml',
      },
    );

    expect(prompt).toContain('饮食：（本次复盘已按用户要求排除该维度）');
    expect(prompt).toContain('饮水：（本次复盘已按用户要求排除该维度）');
    expect(prompt).toContain('饮食：（本次复盘已按用户要求排除该维度）');
    expect(prompt).not.toContain('饮食：早餐有记录 5 天');
    expect(prompt).not.toContain('平均摄入量 1400 ml');
    expect(prompt).toContain('都不要写进信件');
  });

  it('hides journal entries when the journal domain is excluded', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      {
        ...createPack(null),
        excludedDomains: ['journal'],
        journalMeta: {
          count: 1,
          entries: [{ date: '2026-03-10', length: 120, excerpt: '今天很累' }],
        },
      },
    );

    expect(prompt).toContain('日记：（本次复盘已按用户要求排除该维度）');
    expect(prompt).not.toContain('今天很累');
  });

  it('keeps real summaries when nothing is excluded', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
    );

    expect(prompt).toContain('任务：本周任务 3 项，完成 1 项，跳过 0 项，完成率 33%');
    expect(prompt).not.toContain('本次复盘已按用户要求排除该维度');
  });
});

// F19（v3 批次2）：用户口头声称必须与记录核验，不得写成既成事实。
describe('reflection fact-verification for user claims (F19)', () => {
  it('requires unverified user claims to be reported as missing from records', () => {
    const prompt = buildReflectionSystemPrompt();

    expect(prompt).toContain('口头声称');
    expect(prompt).toContain('如实说明记录里没有');
    expect(prompt).toContain('不得基于未核验的声称');
  });
});
