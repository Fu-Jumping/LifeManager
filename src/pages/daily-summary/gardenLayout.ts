import type { DailySummarySections } from '../../types';

export type DailySummaryGardenCardKey =
  | 'sleep'
  | 'focus'
  | 'diet'
  | 'journal'
  | 'goals'
  | 'tomorrow';

export type DailySummaryGardenLayoutSize = 'compact' | 'fill' | 'tall';

export interface DailySummaryGardenLayoutItem {
  key: DailySummaryGardenCardKey;
  size: DailySummaryGardenLayoutSize;
}

export type DailySummaryGardenLayoutColumn = DailySummaryGardenLayoutItem[];

export interface DailySummaryGardenLayout {
  columns: DailySummaryGardenLayoutColumn[];
}

const resolveCardVisibility = (
  sections: DailySummarySections,
): Record<DailySummaryGardenCardKey, boolean> => ({
  sleep: sections.sleep,
  focus: sections.focus,
  diet: sections.diet,
  journal: sections.journal,
  goals: sections.tasks || sections.projectProgress || sections.habits,
  tomorrow: sections.tomorrowTasks,
});

const buildPairedColumn = (
  top: DailySummaryGardenCardKey,
  bottom: DailySummaryGardenCardKey,
  visibility: Record<DailySummaryGardenCardKey, boolean>,
): DailySummaryGardenLayoutColumn => {
  const items: DailySummaryGardenLayoutColumn = [];

  if (visibility[top]) {
    items.push({ key: top, size: 'compact' });
  }
  if (visibility[bottom]) {
    items.push({ key: bottom, size: 'fill' });
  }

  if (items.length === 1) {
    return [{ ...items[0], size: 'fill' }];
  }

  return items;
};

export const buildDailySummaryGardenLayout = (
  sections: DailySummarySections,
): DailySummaryGardenLayout => {
  const visibility = resolveCardVisibility(sections);
  const buildTallColumn = (key: DailySummaryGardenCardKey): DailySummaryGardenLayoutColumn => [
    { key, size: 'tall' },
  ];

  const columns: DailySummaryGardenLayoutColumn[] = [
    buildPairedColumn('sleep', 'focus', visibility),
    buildPairedColumn('diet', 'journal', visibility),
    visibility.goals ? buildTallColumn('goals') : [],
    visibility.tomorrow ? buildTallColumn('tomorrow') : [],
  ].filter((column) => column.length > 0);

  return { columns };
};
