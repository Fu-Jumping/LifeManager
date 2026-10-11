import type { AIReflectionCoverage } from '../../../types/ai';

export const COVERAGE_ROWS: { key: keyof AIReflectionCoverage; label: string }[] = [
  { key: 'task', label: '任务' },
  { key: 'focus', label: '专注' },
  { key: 'sleep', label: '睡眠' },
  { key: 'diet', label: '饮食' },
  { key: 'water', label: '饮水' },
  { key: 'habit', label: '习惯' },
  { key: 'journal', label: '日记' },
];
