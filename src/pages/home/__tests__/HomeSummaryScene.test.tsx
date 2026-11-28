import { describe, expect, it } from 'vitest';

import {
  HOME_CARD_COLUMN_GROUPS_THREE,
  HOME_CARD_ORDER,
  buildHomeCardColumns,
} from '../homeCardLayout';
import { resolveHomeColumnCount } from '../useHomeColumnCount';

describe('HomeSummaryScene layout', () => {
  it('keeps three columns at the design width even with a 15px scrollbar gutter', () => {
    expect(resolveHomeColumnCount(960)).toBe(3);
    expect(resolveHomeColumnCount(945)).toBe(3);
    expect(resolveHomeColumnCount(920)).toBe(2);
    expect(resolveHomeColumnCount(905)).toBe(2);
    expect(resolveHomeColumnCount(625)).toBe(2);
    expect(resolveHomeColumnCount(585)).toBe(1);
  });

  it('keeps the two-column and one-column reading order', () => {
    expect(HOME_CARD_ORDER).toEqual(['sleep', 'goals', 'diet', 'habits', 'focus', 'journal']);
  });

  it('splits into the three confirmed semantic columns', () => {
    expect(HOME_CARD_COLUMN_GROUPS_THREE).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 3)).toEqual([
      ['journal'],
      ['goals', 'habits'],
      ['focus', 'sleep', 'diet'],
    ]);
  });

  it('filters hidden cards inside the three semantic columns', () => {
    expect(buildHomeCardColumns(['journal', 'goals', 'sleep', 'diet'], 3)).toEqual([
      ['journal'],
      ['goals'],
      ['sleep', 'diet'],
    ]);
  });

  it('splits into two balanced columns in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 2)).toEqual([
      ['sleep', 'goals', 'diet'],
      ['habits', 'focus', 'journal'],
    ]);
  });

  it('falls back to one column in the existing reading order', () => {
    expect(buildHomeCardColumns(HOME_CARD_ORDER, 1)).toEqual([HOME_CARD_ORDER]);
  });
});
