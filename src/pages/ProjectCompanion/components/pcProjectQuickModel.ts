/** 原型推进方式（原型行 24921-24923：计数推进/时长累计/天数坚持）。 */
export const PROJECT_ADVANCE_KINDS = ['计数推进', '时长累计', '天数坚持'] as const;
export type ProjectAdvanceKind = (typeof PROJECT_ADVANCE_KINDS)[number];

/** 原型标识色板（原型行 24957-24961）。 */
export const PROJECT_SWATCH_COLORS = [
  { color: '#1688be', name: '蓝色' },
  { color: '#2a8851', name: '绿色' },
  { color: '#7950c9', name: '紫色' },
  { color: '#d98b16', name: '琥珀' },
  { color: '#d92e22', name: '朱红' },
];

export const PROJECT_TIME_UNITS = ['分钟', '小时'] as const;
export type ProjectTimeUnit = (typeof PROJECT_TIME_UNITS)[number];

export const normalizeTimeUnit = (unit?: string): ProjectTimeUnit => (
  unit === '小时' ? '小时' : '分钟'
);

export interface ProjectQuickConfig {
  type: 'time' | 'count';
  unit: string;
  total: number;
  currentCount?: number;
}

/** 推进方式 → progressConfig 映射：天数坚持 = count + unit「天」（taskProgress 的 day 语义）。 */
export const kindToConfig = (
  kind: ProjectAdvanceKind,
  unit: string,
  total: number,
  currentCount?: number,
): ProjectQuickConfig => {
  if (kind === '时长累计') {
    return { type: 'time', unit: normalizeTimeUnit(unit), total };
  }
  if (kind === '天数坚持') {
    return { type: 'count', unit: '天', total, currentCount };
  }
  return { type: 'count', unit: unit || '套', total, currentCount };
};

export const kindFromTask = (task: {
  progressConfig?: { type: 'time' | 'count'; unit?: string } | null;
}): ProjectAdvanceKind => {
  const config = task.progressConfig;
  if (!config) return '计数推进';
  if (config.unit === '天') return '天数坚持';
  if (config.type === 'time') return '时长累计';
  return '计数推进';
};

/** 推进方式联动默认（原型行 33992-34000）：时长累计 → 分钟/600/步长 30；天数坚持 → 天/21/1；计数 → 套/10/1。 */
export const kindDefaults = (kind: ProjectAdvanceKind): { unit: string; total: number; step: number } => {
  if (kind === '时长累计') return { unit: '分钟', total: 600, step: 30 };
  if (kind === '天数坚持') return { unit: '天', total: 21, step: 1 };
  return { unit: '套', total: 10, step: 1 };
};
