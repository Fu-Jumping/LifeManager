import { describe, expect, it } from 'vitest';
import type {
  AIAssistantFocusCandidate,
  AIAssistantHabitRecordCandidate,
} from '../../types/ai';
import type { Habit, Task } from '../../types';
import {
  rankFocusHabitTargets,
  rankFocusTaskTargets,
  rankHabitRecordTargets,
} from './candidateTargetSuggestions';

const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '高数复习',
  description: '',
  status: 'todo',
  scene: 'study',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-04-17T08:00:00.000Z',
  updatedAt: '2026-04-17T08:00:00.000Z',
  ...overrides,
});

const createHabit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: '睡前复盘',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  timeOfDay: 'evening',
  archived: false,
  createdAt: '2026-04-17T08:00:00.000Z',
  updatedAt: '2026-04-17T08:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('candidateTargetSuggestions', () => {
  it('keeps focus task shortcuts deterministic when scores tie', () => {
    const candidate: AIAssistantFocusCandidate = {
      tag: '完全无关',
      content: '没有命中线索',
    };
    const tasks = [
      createTask({
        id: 'task-b',
        title: 'Beta task',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createTask({
        id: 'task-a',
        title: 'Alpha task',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createTask({
        id: 'task-c',
        title: 'Gamma task',
        updatedAt: '2026-04-17T08:00:00.000Z',
      }),
    ];

    const ranked = rankFocusTaskTargets(candidate, tasks);

    expect(ranked.map((item) => item.task.id)).toEqual(['task-a', 'task-b', 'task-c']);
  });

  it('keeps focus habit shortcuts deterministic when scores tie', () => {
    const candidate: AIAssistantFocusCandidate = {
      tag: '完全无关',
      content: '没有命中线索',
    };
    const habits = [
      createHabit({
        id: 'habit-b',
        title: 'Beta habit',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createHabit({
        id: 'habit-a',
        title: 'Alpha habit',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createHabit({
        id: 'habit-c',
        title: 'Gamma habit',
        updatedAt: '2026-04-17T08:00:00.000Z',
      }),
    ];

    const ranked = rankFocusHabitTargets(candidate, habits);

    expect(ranked.map((item) => item.habit.id)).toEqual(['habit-a', 'habit-b', 'habit-c']);
  });

  it('keeps habit-record shortcuts deterministic when scores tie', () => {
    const candidate: AIAssistantHabitRecordCandidate = {
      habitTargetHint: '完全无关',
      note: '没有命中线索',
    };
    const habits = [
      createHabit({
        id: 'habit-b',
        title: 'Beta habit',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createHabit({
        id: 'habit-a',
        title: 'Alpha habit',
        updatedAt: '2026-04-18T08:00:00.000Z',
      }),
      createHabit({
        id: 'habit-c',
        title: 'Gamma habit',
        updatedAt: '2026-04-17T08:00:00.000Z',
      }),
    ];

    const ranked = rankHabitRecordTargets(candidate, habits);

    expect(ranked.map((item) => item.habit.id)).toEqual(['habit-a', 'habit-b', 'habit-c']);
  });
});
