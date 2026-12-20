export type HomeCardKey = 'sleep' | 'goals' | 'diet' | 'habits' | 'focus' | 'journal';

// 2 列 / 1 列沿用原设计稿的整列阅读顺序。
export const HOME_CARD_ORDER: HomeCardKey[] = ['sleep', 'goals', 'diet', 'habits', 'focus', 'journal'];

// 3 列使用本轮确认的语义分组：左列今日记录，中列计划/坚持，右列专注/身体状态。
export const HOME_CARD_COLUMN_GROUPS_THREE: HomeCardKey[][] = [
  ['journal'],
  ['goals', 'habits'],
  ['focus', 'sleep', 'diet'],
];

export const buildHomeCardColumns = (
  keys: HomeCardKey[],
  columns: 1 | 2 | 3,
): HomeCardKey[][] => {
  if (columns >= 3) {
    return HOME_CARD_COLUMN_GROUPS_THREE
      .map((column) => column.filter((key) => keys.includes(key)))
      .filter((column) => column.length > 0);
  }
  if (columns === 2) {
    const splitIndex = Math.ceil(keys.length / 2);
    return [keys.slice(0, splitIndex), keys.slice(splitIndex)].filter(
      (column) => column.length > 0,
    );
  }
  return keys.length > 0 ? [keys] : [];
};
