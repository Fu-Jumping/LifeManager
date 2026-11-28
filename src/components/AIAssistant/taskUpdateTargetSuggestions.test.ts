import { describe, expect, it } from 'vitest';
import type { AIAssistantTaskUpdateCandidate } from '../../types/ai';
import type { Task } from '../../types';
import { GENERIC_TARGET_KEYWORDS } from '../../shared/ai/genericTargetKeywords';
import { rankTaskUpdateTargets } from './taskUpdateTargetSuggestions';

const createTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  id: overrides.id,
  title: overrides.title,
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-04-17T08:00:00.000Z',
  updatedAt: '2026-04-17T08:00:00.000Z',
  ...overrides,
});

describe('rankTaskUpdateTargets', () => {
  it('prioritizes title matches before broader related tasks', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '找导师',
      scene: 'study',
      planDate: '2026-04-20',
    };

    const ranked = rankTaskUpdateTargets(candidate, [
      createTask({
        id: 'task-1',
        title: '准备周报',
        description: '周三找导师前先整理问题',
        scene: 'study',
        planDate: '2026-04-20',
      }),
      createTask({
        id: 'task-2',
        title: '联系导师确认答辩时间',
        scene: 'study',
        planDate: '2026-04-20',
      }),
      createTask({
        id: 'task-3',
        title: '找导师',
        scene: 'study',
        planDate: '2026-04-20',
      }),
      createTask({
        id: 'task-4',
        title: '买牛奶',
        scene: 'life',
      }),
    ]);

    expect(ranked.map((item) => item.task.id)).toEqual([
      'task-3',
      'task-2',
      'task-1',
      'task-4',
    ]);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
    expect(ranked[1].score).toBeGreaterThan(ranked[2].score);
  });

  it('falls back to most recently updated tasks when no hint is available', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '',
    };

    const ranked = rankTaskUpdateTargets(candidate, [
      createTask({
        id: 'task-old',
        title: '旧任务',
        updatedAt: '2026-04-16T08:00:00.000Z',
      }),
      createTask({
        id: 'task-new',
        title: '新任务',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
    ]);

    expect(ranked.map((item) => item.task.id)).toEqual(['task-new', 'task-old']);
  });
});

// JT09（内容分拣专项）：通用词眼停用名单——「开题报告」只与「实验报告」共享
// 「报告」两字时，旧评分会把 220 满分档记给这条两字碎片，跨过相关性下限并
// 自动升级错误目标。停用后：通用词眼碎片不计分，纯通用 hint 的整串包含档
// 同样不计分，只有精确相等（用户说出了任务全名）保留高把握。
describe('通用词眼停用名单（JT09 目标错认防线）', () => {
  const seedLikeTasks = [
    createTask({
      id: 't07',
      title: '实验报告',
      scene: 'study',
      planDate: '2026-10-15',
    }),
    createTask({
      id: 't05',
      title: '高数作业',
      scene: 'study',
      planDate: '2026-10-14',
    }),
  ];

  it('开题报告不再命中实验报告：通用碎片「报告」不计分，总分低于相关性下限', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '开题报告',
      planDate: '2026-10-12',
      status: 'completed',
    };

    const ranked = rankTaskUpdateTargets(candidate, seedLikeTasks);
    // 220 是 MIN_TASK_UPDATE_TARGET_SCORE：低于它就不会被候选升级/取消/进度
    // 等提案链路自动指认，候选保留人工确认。两个种子任务都只是保底分（具体
    // 词眼零命中），排序回退到名称序，这里只断言得分上限。
    expect(ranked[0].score).toBeLessThan(220);
    expect(ranked[1].score).toBeLessThan(220);
  });

  it('具体词眼仍然命中：数据库作业唯一胜出高数作业', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '数据库作业',
    };

    const ranked = rankTaskUpdateTargets(candidate, [
      createTask({ id: 't06', title: '数据库作业', scene: 'study' }),
      createTask({ id: 't05', title: '高数作业', scene: 'study' }),
    ]);
    expect(ranked[0].task.id).toBe('t06');
    expect(ranked[0].score).toBeGreaterThanOrEqual(220);
    expect(ranked[1].score).toBeLessThan(220);
  });

  it('实验报告指认实验报告不受停用名单影响', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '实验报告',
      status: 'completed',
    };

    const ranked = rankTaskUpdateTargets(candidate, seedLikeTasks);
    expect(ranked[0].task.id).toBe('t07');
    expect(ranked[0].score).toBeGreaterThanOrEqual(220);
  });

  it('纯通用 hint 只认精确相等：任务全名「报告」仍 1000 档，包含档被拦', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '报告',
      status: 'completed',
    };

    const ranked = rankTaskUpdateTargets(candidate, [
      createTask({ id: 'task-report', title: '报告' }),
      createTask({ id: 't07', title: '实验报告', scene: 'study' }),
    ]);
    const exact = ranked.find((item) => item.task.id === 'task-report');
    const partial = ranked.find((item) => item.task.id === 't07');
    expect(exact?.score).toBeGreaterThanOrEqual(1000);
    expect(partial?.score).toBeLessThan(220);
  });

  it('停用名单逐词锁定', () => {
    expect(GENERIC_TARGET_KEYWORDS).toEqual([
      '报告',
      '作业',
      '论文',
      '练习',
      '复习',
      '考试',
      '汇报',
      '总结',
      '打卡',
    ]);
  });
});
