import { describe, expect, it } from 'vitest';

import { buildStartupThemeSnapshot } from './startupTheme';

describe('startup theme snapshot', () => {
  it('normalizes legacy dark theme aliases to the default accent', () => {
    const snapshot = buildStartupThemeSnapshot('dark', new Date('2026-04-23T10:00:00'));

    expect(snapshot.userTheme).toBe('emerald');
    expect(snapshot.theme).toBe('emerald');
    expect(snapshot.backgroundColor).toBe('#F0FDF4');
    expect(snapshot.colorScheme).toBe('light');
  });

  it.each([
    ['soil', 'emerald'],
    ['auto', 'emerald'],
    ['system', 'emerald'],
    ['light', 'emerald'],
    ['sunset', 'sunset'],
    ['sky', 'sky'],
  ] as const)('normalizes %s to %s', (input, expected) => {
    const snapshot = buildStartupThemeSnapshot(input, new Date('2026-04-23T15:00:00'));

    expect(snapshot.userTheme).toBe(expected);
    expect(snapshot.theme).toBe(expected);
    expect(snapshot.backgroundColor).toBe('#F0FDF4');
    expect(snapshot.colorScheme).toBe('light');
  });
});
