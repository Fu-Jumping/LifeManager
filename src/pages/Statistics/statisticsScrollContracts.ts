// 统计页滚动合同（GUARDRAILS §2.8.2 残余条款）。
// 原型骨架（决策 S-1）下主画布 .wb-center-stage 自滚并挂 scroll-hint-y；
// 白名单只剩热力图「近半年 / 近一年」长条形态的横滚容器（决策 S-5）。
export const STATISTICS_SCROLL_TEST_IDS = [
  'statistics-heatmap-scroll',
  'statistics-legend-scroll',
] as const;

export type StatisticsScrollTestId = (typeof STATISTICS_SCROLL_TEST_IDS)[number];

export const isAllowedStatisticsScrollTestId = (testId: string): testId is StatisticsScrollTestId =>
  STATISTICS_SCROLL_TEST_IDS.includes(testId as StatisticsScrollTestId);
