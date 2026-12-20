import type { GeneratedIconName } from '../assets/generated-icons/generatedIconManifest';
import { DIET_ICON_CATEGORIES } from '../data/dietIcons';
import type { DietFeeling, MealType } from '../types';

export const MEAL_LABELS: Record<string, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐/零食',
};

export const DEFAULT_MEAL_TIMES: Partial<Record<MealType, string>> = {
  breakfast: '08:00',
  lunch: '12:30',
  dinner: '18:30',
};

export const DIET_ICON_LABEL_MAP: Record<string, string> = DIET_ICON_CATEGORIES.reduce<Record<string, string>>(
  (acc, category) => {
    category.icons.forEach((icon) => {
      acc[icon.id] = icon.label;
    });
    return acc;
  },
  {},
);

export const DIET_IMAGE_FALLBACK_URL =
  'data:image/svg+xml;utf8,'
  + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">'
    + '<rect width="128" height="128" rx="8" fill="rgba(128,128,128,0.14)"/>'
    + '<path d="M28 92l24-26 18 18 14-14 20 22H28z" fill="rgba(128,128,128,0.36)"/>'
    + '<circle cx="46" cy="46" r="9" fill="rgba(128,128,128,0.36)"/>'
    + '</svg>',
  );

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
