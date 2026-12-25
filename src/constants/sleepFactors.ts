// 睡眠影响因素常量（20 项）。
// 从 src/pages/Statistics/components/Sleep/constants.ts 迁出的纯数据版本：
// 原 constants.ts 携带 AntD 图标节点，统计页旧分区组件删除后，
// 导出链与统计派生只需要 id + 文案 + 正负分类，因此抽到公共常量。
export type SleepFactorType = 'promoter' | 'disruptor';

export type SleepFactorMeta = {
  id: string;
  label: string;
  type: SleepFactorType;
};

export const SLEEP_FACTOR_META: SleepFactorMeta[] = [
  // 正向因素
  { id: 'exercise', label: '运动', type: 'promoter' },
  { id: 'reading', label: '阅读', type: 'promoter' },
  { id: 'meditation', label: '冥想', type: 'promoter' },
  { id: 'hot_bath', label: '热水澡', type: 'promoter' },
  { id: 'white_noise', label: '白噪音', type: 'promoter' },
  { id: 'supplements', label: '褪黑素/补剂', type: 'promoter' },
  { id: 'breathing', label: '呼吸练习', type: 'promoter' },
  { id: 'dark_room', label: '黑暗环境', type: 'promoter' },
  { id: 'earplugs_mask', label: '耳塞/眼罩', type: 'promoter' },
  { id: 'aromatherapy', label: '香薰', type: 'promoter' },
  // 负向因素
  { id: 'caffeine', label: '咖啡因', type: 'disruptor' },
  { id: 'alcohol', label: '饮酒', type: 'disruptor' },
  { id: 'late_screen', label: '睡前屏幕', type: 'disruptor' },
  { id: 'stress', label: '压力', type: 'disruptor' },
  { id: 'late_snack', label: '宵夜', type: 'disruptor' },
  { id: 'noise', label: '噪音', type: 'disruptor' },
  { id: 'light', label: '光线干扰', type: 'disruptor' },
  { id: 'temperature', label: '温度不适', type: 'disruptor' },
  { id: 'pain', label: '身体疼痛', type: 'disruptor' },
  { id: 'anxiety', label: '焦虑/思虑', type: 'disruptor' },
];

export const SLEEP_FACTOR_LABELS: Record<string, string> = SLEEP_FACTOR_META.reduce(
  (map, factor) => {
    map[factor.id] = factor.label;
    return map;
  },
  {} as Record<string, string>,
);

const SLEEP_FACTOR_ALIASES: Record<string, string> = {
  酒精: 'alcohol',
  饮酒: 'alcohol',
};

export const getSleepFactorMeta = (id: string): SleepFactorMeta | undefined => {
  const canonicalId = SLEEP_FACTOR_ALIASES[id] ?? id;
  return SLEEP_FACTOR_META.find((factor) => factor.id === canonicalId);
};
