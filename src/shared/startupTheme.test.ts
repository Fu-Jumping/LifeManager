import { describe, expect, it } from 'vitest';

import { buildStartupThemeSnapshot } from './startupTheme';

describe('startup theme snapshot', () => {
  it('resolves dark theme aliases to the soil preset', () => {
    const snapshot = buildStartupThemeSnapshot('dark', new Date('2026-04-23T10:00:00'));

    expect(snapshot.userTheme).toBe('dark');
    expect(snapshot.theme).toBe('soil');
    expect(snapshot.backgroundColor).toBe('#111827');
    expect(snapshot.colorScheme).toBe('dark');
  });

  it('keeps fixed presets unchanged', () => {
    const snapshot = buildStartupThemeSnapshot('sunset', new Date('2026-04-23T10:00:00'));

    expect(snapshot.userTheme).toBe('sunset');
    expect(snapshot.theme).toBe('sunset');
    expect(snapshot.backgroundColor).toBe('#F5F3FF');
    expect(snapshot.colorScheme).toBe('light');
  });

  it('resolves auto theme to the night preset after 19:00', () => {
    const snapshot = buildStartupThemeSnapshot('auto', new Date('2026-04-23T21:00:00'));

    expect(snapshot.userTheme).toBe('auto');
    expect(snapshot.theme).toBe('soil');
    expect(snapshot.colorScheme).toBe('dark');
  });

  it('resolves system theme to the afternoon preset during the day', () => {
    const snapshot = buildStartupThemeSnapshot('system', new Date('2026-04-23T15:00:00'));

    expect(snapshot.userTheme).toBe('system');
    expect(snapshot.theme).toBe('sky');
    expect(snapshot.colorScheme).toBe('light');
  });
});
