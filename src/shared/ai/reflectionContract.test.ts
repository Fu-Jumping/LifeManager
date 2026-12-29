// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AI_REFLECTION_JSON_SCHEMA,
  buildReflectionSystemPrompt,
  buildReflectionUserPrompt,
  isWeeklyReflectionRequest,
  normalizeAIReflectionLetterResult,
} from './reflectionContract';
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

describe('reflectionContract prompts', () => {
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

  it('keeps the no-last-week fallback unchanged and omits local AI operation digest', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      createPack(null),
    );

    expect(prompt).toContain('- 没有上周反思信');
    expect(prompt).not.toContain('对账：');
    expect(prompt).not.toContain('AI 操作周记');
    expect(prompt).not.toContain('aiActionExecutions');
  });

  it('enforces tone, safety, scope, and per-observation structure constraints in system prompt', () => {
    const systemPrompt = buildReflectionSystemPrompt();

    expect(systemPrompt).toContain('对账');
    expect(systemPrompt).toContain('不问责');
    expect(systemPrompt).toContain('内容安全红线');
    expect(systemPrompt).toContain('结构硬约束');
    expect(systemPrompt).toContain('范围限定');
    expect(systemPrompt).toContain('严格请求分寸');
    expect(systemPrompt).toContain('口头声称');
  });

  it('masks excluded diet/water/journal domains instead of leaking real summaries (F13)', () => {
    const prompt = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      {
        ...createPack(null),
        excludedDomains: ['diet', 'water', 'journal'],
        dietSummary: '早餐有记录 5 天；午餐有记录 4 天',
        waterSummary: '记录天数 5；达标 3 天；平均摄入量 1400 ml',
        journalMeta: {
          count: 1,
          entries: [{ date: '2026-03-10', length: 120, excerpt: '今天很累' }],
        },
      },
      '只复盘学习，别提吃饭睡觉',
    );

    expect(prompt).toContain('用户本次要求：只复盘学习，别提吃饭睡觉');
    expect(prompt).toContain('饮食：（本次复盘已按用户要求排除该维度）');
    expect(prompt).toContain('饮水：（本次复盘已按用户要求排除该维度）');
    expect(prompt).toContain('日记：（本次复盘已按用户要求排除该维度）');
    expect(prompt).not.toContain('平均摄入量 1400 ml');
    expect(prompt).not.toContain('今天很累');
  });

  it('masks lastWeek lines and memoryCardTitles referencing excluded domains (AI-047)', () => {
    const promptWithExcludedAction = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      {
        ...createPack({
          letterId: 'letter-prev',
          actionTitle: '本周尝试 23:30 前入睡',
          actionStatus: 'confirmed',
          confirmedTaskId: 'task-sleep',
          taskStatus: 'open',
          audit: {
            total: 1,
            confirmedCount: 1,
            completedCount: 0,
            notDoneItems: ['本周尝试 23:30 前入睡'],
            aiUndoneItems: [],
          },
        }),
        excludedDomains: ['sleep', 'diet'],
        memoryCardTitles: [
          '习惯在 23:30 前熬夜刷手机后入睡',
          '早饭偏好全麦面包',
          '每天喝水目标 2000ml',
          '喜欢用番茄钟专注学习',
        ],
      },
      '别提睡眠和饮食',
    );

    expect(promptWithExcludedAction).toContain('上周行动：（本次复盘已按用户要求排除该维度）');
    expect(promptWithExcludedAction).not.toContain('23:30 前入睡');
    expect(promptWithExcludedAction).not.toContain('熬夜刷手机');
    expect(promptWithExcludedAction).not.toContain('早饭偏好全麦面包');
    expect(promptWithExcludedAction).not.toContain('每天喝水目标 2000ml');
    expect(promptWithExcludedAction).toContain('已确认记忆卡标题：喜欢用番茄钟专注学习');

    const promptWithMixedAudit = buildReflectionUserPrompt(
      '2026-03-15',
      'Asia/Shanghai',
      {
        ...createPack({
          letterId: 'letter-prev',
          actionTitle: '每天专注 2 个番茄钟',
          actionStatus: 'confirmed',
          confirmedTaskId: 'task-focus',
          taskStatus: 'open',
          audit: {
            total: 2,
            confirmedCount: 2,
            completedCount: 0,
            notDoneItems: ['每天专注 2 个番茄钟', '今晚早睡不熬夜'],
            aiUndoneItems: ['补记早餐热量'],
          },
        }),
        excludedDomains: ['sleep', 'diet'],
      },
    );

    expect(promptWithMixedAudit).toContain('上周建议的行动：每天专注 2 个番茄钟');
    expect(promptWithMixedAudit).not.toContain('今晚早睡不熬夜');
    expect(promptWithMixedAudit).not.toContain('补记早餐热量');
    expect(promptWithMixedAudit).toContain('另有 2 条关联条目涉及本次已排除维度，已略去');
  });
});

describe('reflectionContract request detection & normalization', () => {
  it('recognizes weekly reflection requests while guarding non-reflection objects and writing genres', () => {
    expect(isWeeklyReflectionRequest('帮我做本周复盘')).toBe(true);
    expect(isWeeklyReflectionRequest('给我写一封本周反思信')).toBe(true);
    expect(isWeeklyReflectionRequest('再写一封狠一点的')).toBe(true);
    expect(isWeeklyReflectionRequest('帮我复盘这道数学题')).toBe(false);
    expect(isWeeklyReflectionRequest('再写一封请假邮件')).toBe(false);
  });

  it('downgrades sufficient observations to limited when local coverage is below threshold', () => {
    const normalized = normalizeAIReflectionLetterResult(
      {
        observations: [
          {
            dimension: 'sleep',
            text: '睡眠规律一般。',
            dataStatus: 'sufficient',
            evidence: ['仅记录 1 天'],
          },
        ],
        suggestedAction: { title: '今晚 23:30 前入睡', detail: '提前放下手机' },
        lastWeekReviewComment: '',
        encouragement: '稳步推进中。',
      },
      {
        task: 1,
        focus: 0.8,
        sleep: 0.14,
        diet: 0.5,
        water: 0.5,
        habit: 0.5,
        journal: 0.5,
      },
    );

    expect(normalized.observations[0]?.dataStatus).toBe('limited');
    expect(normalized.suggestedAction).toEqual({
      title: '今晚 23:30 前入睡',
      note: '提前放下手机',
    });
  });

  it('LLM-01: keeps suggestedAction.note required & nullable for strict mode and lists dimension enum in system prompt', () => {
    expect(AI_REFLECTION_JSON_SCHEMA.properties.suggestedAction.required).toEqual(['title', 'note']);
    expect(AI_REFLECTION_JSON_SCHEMA.properties.suggestedAction.properties.note.type).toEqual([
      'string',
      'null',
    ]);

    const normalizedWithNullNote = normalizeAIReflectionLetterResult({
      observations: [],
      suggestedAction: { title: '明早喝一杯温水', note: null },
      lastWeekReviewComment: '',
      encouragement: '继续保持。',
    });
    expect(normalizedWithNullNote.suggestedAction).toEqual({ title: '明早喝一杯温水' });

    const systemPrompt = buildReflectionSystemPrompt();
    for (const dim of ['task', 'focus', 'sleep', 'diet', 'water', 'habit', 'journal', 'overall']) {
      expect(systemPrompt).toContain(dim);
    }
  });
});
