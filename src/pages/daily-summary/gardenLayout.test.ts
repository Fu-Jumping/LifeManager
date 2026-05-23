import { describe, expect, it } from 'vitest';

import { buildDailySummaryGardenLayout } from './gardenLayout';

describe('buildDailySummaryGardenLayout', () => {
  it('builds the six-card garden columns when all sections are visible', () => {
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

    expect(layout.columns).toEqual([
      [
        { key: 'sleep', size: 'compact' },
        { key: 'focus', size: 'fill' },
      ],
      [
        { key: 'diet', size: 'compact' },
        { key: 'journal', size: 'fill' },
      ],
      [{ key: 'goals', size: 'tall' }],
      [{ key: 'tomorrow', size: 'tall' }],
    ]);
  });

  it('keeps focus anchored in the first column when sleep is hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: false,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: false,
      habits: false,
      tomorrowTasks: true,
    });

    expect(layout.columns[0]).toEqual([{ key: 'focus', size: 'fill' }]);
    expect(layout.columns).toHaveLength(4);
  });

  it('promotes diet to a full column card when journal is hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: true,
      diet: true,
      journal: false,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });

    expect(layout.columns[1]).toEqual([{ key: 'diet', size: 'fill' }]);
    expect(layout.columns).toHaveLength(4);
  });

  it('keeps journal as a full column card when diet is hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: true,
      diet: false,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });

    expect(layout.columns[1]).toEqual([{ key: 'journal', size: 'fill' }]);
    expect(layout.columns).toHaveLength(4);
  });

  it('promotes sleep to a full column card when focus is hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: false,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });

    expect(layout.columns[0]).toEqual([{ key: 'sleep', size: 'fill' }]);
    expect(layout.columns).toHaveLength(4);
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

    expect(layout.columns).toEqual([
      [
        { key: 'sleep', size: 'compact' },
        { key: 'focus', size: 'fill' },
      ],
      [{ key: 'journal', size: 'fill' }],
      [{ key: 'tomorrow', size: 'tall' }],
    ]);
  });

  it('drops the tomorrow card when tomorrow tasks are hidden', () => {
    const layout = buildDailySummaryGardenLayout({
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: false,
    });

    expect(layout.columns).toEqual([
      [
        { key: 'sleep', size: 'compact' },
        { key: 'focus', size: 'fill' },
      ],
      [
        { key: 'diet', size: 'compact' },
        { key: 'journal', size: 'fill' },
      ],
      [{ key: 'goals', size: 'tall' }],
    ]);
  });
});
