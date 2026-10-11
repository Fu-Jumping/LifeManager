const DIMENSION_LABELS: Record<string, string> = {
  task: '任务',
  focus: '专注',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '习惯',
  journal: '日记',
  overall: '整体',
};

export const reflectionDimensionLabel = (dimension: string): string =>
  DIMENSION_LABELS[dimension] ?? '整体';
