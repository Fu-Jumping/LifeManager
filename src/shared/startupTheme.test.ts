import { describe, expect, it } from 'vitest';

import { buildStartupThemeSnapshot } from './startupTheme';

describe('startup theme snapshot', () => {
  it('normalizes legacy dark theme aliases to the default accent', () => {
    const snapshot = buildStartupThemeSnapshot('dark', new Date('2026-04-23T10:00:00'));

    expect(snapshot.userTheme).toBe('emerald');
    expect(snapshot.theme).toBe('emerald');
    expect(snapshot.backgroundColor).toBe('#FBF9F6');
    expect(snapshot.colorScheme).toBe('light');
  });

  it('keeps the native boot splash on the paper background and font contract', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const bootHtml = readFileSync('index.html', 'utf8');

    expect(bootHtml).not.toContain('#F0FDF4');
    expect(bootHtml).toContain('background: #FBF9F6;');
    expect(bootHtml).toContain("font-family: 'OPPO Sans 4.0', 'Noto Sans SC', 'Microsoft YaHei', sans-serif;");
    expect(bootHtml).toContain('color: #1B1C1A;');
    expect(bootHtml).toContain('background: #2A8851;');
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
    expect(snapshot.backgroundColor).toBe('#FBF9F6');
    expect(snapshot.colorScheme).toBe('light');
  });
});
