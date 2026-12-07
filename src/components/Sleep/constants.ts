import type { GeneratedIconName } from '../../assets/generated-icons/generatedIconManifest';

export type SleepTagType = 'negative' | 'positive';

export type SleepTagOption = {
  label: string;
  value: string;
  type: SleepTagType;
  iconName: GeneratedIconName;
};

export type SleepQualityOption = {
  value: 1 | 2 | 3 | 4 | 5;
  label: string;
  iconName: GeneratedIconName;
  desc: string;
};

export type WakeEnergyOption = {
  value: 1 | 2 | 3 | 4 | 5;
  label: string;
  iconName: GeneratedIconName;
};

export const SLEEP_TAGS: SleepTagOption[] = [
  // Negative Factors
  { label: '咖啡因', value: 'caffeine', type: 'negative', iconName: 'sleep-factor-caffeine' },
  { label: '睡前屏幕', value: 'late_screen', type: 'negative', iconName: 'sleep-factor-late-screen' },
  { label: '酒精', value: 'alcohol', type: 'negative', iconName: 'sleep-factor-alcohol' },
  { label: '压力', value: 'stress', type: 'negative', iconName: 'sleep-factor-stress' },
  { label: '宵夜', value: 'late_snack', type: 'negative', iconName: 'sleep-factor-late-snack' },
  { label: '噪音', value: 'noise', type: 'negative', iconName: 'sleep-factor-noise' },
  { label: '光线干扰', value: 'light', type: 'negative', iconName: 'sleep-factor-light' },
  { label: '温度不适', value: 'temperature', type: 'negative', iconName: 'sleep-factor-temperature' },
  { label: '身体疼痛', value: 'pain', type: 'negative', iconName: 'sleep-factor-pain' },
  { label: '焦虑/思虑', value: 'anxiety', type: 'negative', iconName: 'sleep-factor-anxiety' },

  // Positive Factors
  { label: '冥想', value: 'meditation', type: 'positive', iconName: 'sleep-factor-meditation' },
  { label: '阅读', value: 'reading', type: 'positive', iconName: 'sleep-factor-reading' },
  { label: '运动', value: 'exercise', type: 'positive', iconName: 'sleep-factor-exercise' },
  { label: '热水澡', value: 'hot_bath', type: 'positive', iconName: 'sleep-factor-hot-bath' },
  { label: '白噪音', value: 'white_noise', type: 'positive', iconName: 'sleep-factor-white-noise' },
  { label: '褪黑素/补剂', value: 'supplements', type: 'positive', iconName: 'sleep-factor-supplements' },
  { label: '呼吸练习', value: 'breathing', type: 'positive', iconName: 'sleep-factor-breathing' },
  { label: '黑暗环境', value: 'dark_room', type: 'positive', iconName: 'sleep-factor-dark-room' },
  { label: '耳塞/眼罩', value: 'earplugs_mask', type: 'positive', iconName: 'sleep-factor-earplugs-mask' },
  { label: '香薰', value: 'aromatherapy', type: 'positive', iconName: 'sleep-factor-aromatherapy' },
];

/* 档位显示文字对齐原型 #page-health（质量：很差/较差/一般/较好/很好；精力：极差/疲惫/一般/恢复/充沛）。
   记录持久化的是数字档位（SleepRecord.quality / wakeEnergy：1~5），label 仅是显示名，
   改文字不影响旧记录与同步。 */
export const QUALITY_OPTIONS: SleepQualityOption[] = [
  { value: 1, label: '很差', iconName: 'sleep-quality-1', desc: '整夜辗转反侧' },
  { value: 2, label: '较差', iconName: 'sleep-quality-2', desc: '醒来依然疲惫' },
  { value: 3, label: '一般', iconName: 'sleep-quality-3', desc: '勉强恢复精力' },
  { value: 4, label: '较好', iconName: 'sleep-quality-4', desc: '精神饱满' },
  { value: 5, label: '很好', iconName: 'sleep-quality-5', desc: '充满活力' },
];

export const WAKE_ENERGY_OPTIONS: WakeEnergyOption[] = [
  { value: 1, label: '极差', iconName: 'wake-energy-1' },
  { value: 2, label: '疲惫', iconName: 'wake-energy-2' },
  { value: 3, label: '一般', iconName: 'wake-energy-3' },
  { value: 4, label: '恢复', iconName: 'wake-energy-4' },
  { value: 5, label: '充沛', iconName: 'wake-energy-5' },
];
