import type { GeneratedIconName } from '../assets/generated-icons/generatedIconManifest';
import type { DietFeeling, MealType } from '../types';

export const MEAL_LABELS: Record<string, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐/零食',
};

export const MEAL_ICON_NAMES: Record<MealType, GeneratedIconName> = {
  breakfast: 'diet-meal-breakfast',
  lunch: 'diet-meal-lunch',
  dinner: 'diet-meal-dinner',
  snack: 'diet-meal-snack',
};

export const FEELING_LABELS: Record<string, string> = {
  hungry: '没饱',
  perfect: '正好',
  full: '饱了',
  stuffed: '吃撑',
  greasy: '难吃',
  light: '好吃',
  neutral: '一般',
  energetic: '精力充沛',
  tired: '疲惫',
};

export const FEELING_ICON_NAMES: Partial<Record<DietFeeling, GeneratedIconName>> = {
  hungry: 'diet-feeling-hungry',
  perfect: 'diet-feeling-perfect',
  full: 'diet-feeling-full',
  stuffed: 'diet-feeling-stuffed',
  greasy: 'diet-feeling-greasy',
  light: 'diet-feeling-light',
};

export const DIET_PLATE_PLACEHOLDER_ICON_NAME = 'diet-plate-placeholder' satisfies GeneratedIconName;
export const DIET_WATER_ICON_NAME = 'diet-water' satisfies GeneratedIconName;

export const TAG_LABELS: Record<string, string> = {
  // Existing FoodSource values
  canteen: '食堂',
  takeout: '外卖',
  homemade: '自制/家常',
  restaurant: '堂食/聚餐',
  fruit: '水果',
  snack: '零食',
  drink: '饮料',
  other: '其他',

  // Expanded attributes
  healthy: '健康',
  unhealthy: '不健康',
  'high-protein': '高蛋白',
  'low-carb': '低碳水',
  vegan: '素食',
  spicy: '辛辣',
  sweet: '甜食',
  salty: '咸食',
  greasy: '油腻',
  light: '清淡',
};
