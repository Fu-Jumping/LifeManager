export const STATISTICS_SCROLL_TEST_IDS = [
  'statistics-project-list-scroll',
  'statistics-progress-records-scroll',
  'statistics-heatmap-scroll',
  'statistics-factor-list-scroll',
  'statistics-legend-scroll',
] as const;

export type StatisticsScrollTestId = (typeof STATISTICS_SCROLL_TEST_IDS)[number];

export const isAllowedStatisticsScrollTestId = (testId: string): testId is StatisticsScrollTestId =>
  STATISTICS_SCROLL_TEST_IDS.includes(testId as StatisticsScrollTestId);
