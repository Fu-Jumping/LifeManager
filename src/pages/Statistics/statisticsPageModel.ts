export type StatisticsCategoryKey = 'all' | 'focus' | 'progress' | 'sleep' | 'diet';

export type StatisticsScreenId =
  | 'overview'
  | 'focus-summary'
  | 'focus-detail'
  | 'progress-summary'
  | 'progress-detail'
  | 'progress-heatmap'
  | 'sleep-summary'
  | 'sleep-detail'
  | 'diet-summary'
  | 'diet-detail';

export type StatisticsCategory = {
  key: StatisticsCategoryKey;
  shortLabel: string;
  fullLabel: string;
  iconKey: keyof typeof STATISTICS_CATEGORY_ICON_KEYS;
  screens: StatisticsScreenId[];
};

export const STATISTICS_CATEGORY_ICON_KEYS = {
  all: 'all',
  focus: 'focus',
  progress: 'progress',
  sleep: 'sleep',
  diet: 'diet',
} as const;

export const STATISTICS_CATEGORIES: StatisticsCategory[] = [
  {
    key: 'all',
    shortLabel: '全部',
    fullLabel: '全部总览',
    iconKey: 'all',
    screens: ['overview'],
  },
  {
    key: 'focus',
    shortLabel: '专注',
    fullLabel: '专注与习惯',
    iconKey: 'focus',
    screens: ['focus-summary', 'focus-detail'],
  },
  {
    key: 'progress',
    shortLabel: '项目',
    fullLabel: '进度追踪',
    iconKey: 'progress',
    screens: ['progress-summary', 'progress-detail', 'progress-heatmap'],
  },
  {
    key: 'sleep',
    shortLabel: '睡眠',
    fullLabel: '睡眠分析',
    iconKey: 'sleep',
    screens: ['sleep-summary', 'sleep-detail'],
  },
  {
    key: 'diet',
    shortLabel: '饮食',
    fullLabel: '饮食健康',
    iconKey: 'diet',
    screens: ['diet-summary', 'diet-detail'],
  },
];

export const getStatisticsCategory = (key: StatisticsCategoryKey): StatisticsCategory =>
  STATISTICS_CATEGORIES.find((category) => category.key === key) ?? STATISTICS_CATEGORIES[0];

export const getStatisticsScreenLabel = (screenId: StatisticsScreenId): string => {
  const labels: Record<StatisticsScreenId, string> = {
    overview: '核心总览',
    'focus-summary': '摘要趋势',
    'focus-detail': '明细分布',
    'progress-summary': '项目摘要',
    'progress-detail': '项目明细',
    'progress-heatmap': '贡献热力',
    'sleep-summary': '睡眠趋势',
    'sleep-detail': '影响分析',
    'diet-summary': '饮水趋势',
    'diet-detail': '饮食分布',
  };

  return labels[screenId];
};
