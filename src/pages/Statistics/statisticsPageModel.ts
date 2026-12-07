// 数据统计维度模型：按原型 PAGE 7 的左维度目录 7 项 1:1（决策 S-1 / S-4）。
// 旧「分类短文案 + 横向翻页」合同随翻页舞台退役（决策 S-1），目录直接使用全名。
export type StatisticsCategoryKey = 'all' | 'focus' | 'tasks' | 'progress' | 'habits' | 'sleep' | 'diet';

export type StatisticsCategoryIconKey = (typeof STATISTICS_CATEGORY_ICON_KEYS)[StatisticsCategoryKey];

export type StatisticsCategory = {
  key: StatisticsCategoryKey;
  fullLabel: string;
  iconKey: StatisticsCategoryIconKey;
};

export const STATISTICS_CATEGORY_ICON_KEYS = {
  all: 'table',
  focus: 'bolt',
  tasks: 'checklist',
  progress: 'fire',
  habits: 'star',
  sleep: 'moon',
  diet: 'utensils',
} as const;

export const STATISTICS_CATEGORIES: StatisticsCategory[] = [
  { key: 'all', fullLabel: '全部总览', iconKey: STATISTICS_CATEGORY_ICON_KEYS.all },
  { key: 'focus', fullLabel: '专注投入', iconKey: STATISTICS_CATEGORY_ICON_KEYS.focus },
  { key: 'tasks', fullLabel: '任务完成', iconKey: STATISTICS_CATEGORY_ICON_KEYS.tasks },
  { key: 'progress', fullLabel: '项目与热力图', iconKey: STATISTICS_CATEGORY_ICON_KEYS.progress },
  { key: 'habits', fullLabel: '习惯坚持', iconKey: STATISTICS_CATEGORY_ICON_KEYS.habits },
  { key: 'sleep', fullLabel: '睡眠记录', iconKey: STATISTICS_CATEGORY_ICON_KEYS.sleep },
  { key: 'diet', fullLabel: '饮食与饮水', iconKey: STATISTICS_CATEGORY_ICON_KEYS.diet },
];

export const getStatisticsCategory = (key: StatisticsCategoryKey): StatisticsCategory =>
  STATISTICS_CATEGORIES.find((category) => category.key === key) ?? STATISTICS_CATEGORIES[0];
