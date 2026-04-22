import { describe, expect, it } from 'vitest';
import type { AIAssistantTaskUpdateCandidate } from '../../types/ai';
import type { Task } from '../../types';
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
