import type { DailySummarySections } from '../../types';

export type DailySummaryGardenCardKey =
  | 'focus'
  | 'journal'
  | 'goals'
  | 'tomorrow'
  | 'sleep'
  | 'diet';

export interface DailySummaryGardenLayout {
  primary: DailySummaryGardenCardKey[];
  secondary: DailySummaryGardenCardKey[];
}

const resolvePrimaryVisibility = (
  sections: DailySummarySections,
): Record<'focus' | 'journal' | 'goals' | 'tomorrow', boolean> => ({
  focus: sections.focus,
  journal: sections.journal,
  goals: sections.tasks || sections.projectProgress || sections.habits,
  tomorrow: sections.tomorrowTasks,
});

export const buildDailySummaryGardenLayout = (
  sections: DailySummarySections,
): DailySummaryGardenLayout => {
  const primaryVisibility = resolvePrimaryVisibility(sections);

  const primary: DailySummaryGardenCardKey[] = [];

  if (primaryVisibility.focus) {
    primary.push('focus');
  }
  if (primaryVisibility.journal) {
    primary.push('journal');
  }
  if (primaryVisibility.goals) {
    primary.push('goals');
  }
  if (primaryVisibility.tomorrow) {
    primary.push('tomorrow');
  }

  return {
    primary,
    secondary: [],
  };
};
