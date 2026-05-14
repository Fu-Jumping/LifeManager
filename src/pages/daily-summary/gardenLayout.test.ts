import { describe, expect, it } from 'vitest';

import { buildDailySummaryGardenLayout } from './gardenLayout';

describe('buildDailySummaryGardenLayout', () => {
  it('keeps the four primary cards on the first row when all sections are visible', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });

    expect(layout.primary).toEqual(['focus', 'journal', 'goals', 'tomorrow']);
    expect(layout.secondary).toEqual([]);
  });

  it('keeps a horizontal semantic order when focus is hidden instead of promoting secondary cards', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: false,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: false,
      habits: false,
      tomorrowTasks: true,
    });

    expect(layout.primary).toEqual(['journal', 'goals', 'tomorrow']);
    expect(layout.secondary).toEqual([]);
  });

  it('only keeps the visible semantic cards when both scenic primary cards are hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: false,
      diet: true,
      journal: false,
      tasks: true,
      projectProgress: false,
      habits: true,
      tomorrowTasks: true,
    });

    expect(layout.primary).toEqual(['goals', 'tomorrow']);
    expect(layout.secondary).toEqual([]);
  });

  it('drops the goals card when all goal-related sections are hidden without backfilling from secondary cards', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: true,
      diet: false,
      journal: true,
      tasks: false,
      projectProgress: false,
      habits: false,
      tomorrowTasks: true,
    });

    expect(layout.primary).toEqual(['focus', 'journal', 'tomorrow']);
    expect(layout.secondary).toEqual([]);
  });
});
