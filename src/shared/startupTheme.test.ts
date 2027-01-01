import { describe, expect, it } from 'vitest';

import {
  buildStartupThemeSnapshot,
  isResolvedThemeMode,
  resolveStartupAppearance,
} from './startupTheme';

describe('startup theme snapshot', () => {
  it('normalizes legacy dark theme aliases to the default accent', () => {
    const snapshot = buildStartupThemeSnapshot('dark', new Date('2026-04-23T10:00:00'));

    expect(snapshot.userTheme).toBe('emerald');
    expect(snapshot.theme).toBe('emerald');
    expect(snapshot.backgroundColor).toBe('#FBF9F6');
    expect(snapshot.colorScheme).toBe('light');
  });

  it('keeps the native boot splash on the paper background and offline font contract (AUD-035)', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const bootHtml = readFileSync('index.html', 'utf8');

    expect(bootHtml).not.toContain('#F0FDF4');
    expect(bootHtml).toContain('<html lang="zh-CN">');
    expect(bootHtml).toContain('<title>青竹</title>');
    expect(bootHtml).toContain('background: #FBF9F6;');
    expect(bootHtml).toContain("font-family: 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', system-ui, sans-serif;");
    expect(bootHtml).not.toContain('OPPO Sans 4.0');
    expect(bootHtml).not.toContain('Google Sans Flex');
    expect(bootHtml).toContain('color: #1B1C1A;');
    expect(bootHtml).toContain('background: #2A8851;');
  });

  it.each([
    ['soil', 'soil'],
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

describe('resolveStartupAppearance & 4x6 dual-mode palette', () => {
  it('resolves all 4 appearance modes and warm charcoal dark background', async () => {
    const { DARK_PAPER_BACKGROUND, LIGHT_PAPER_BACKGROUND, resolveStartupAppearance } = await import('./startupTheme');

    expect(resolveStartupAppearance({ interface: { colorModePref: 'light', themeAccent: 'emerald' } })).toMatchObject({
      colorMode: 'light',
      colorScheme: 'light',
      backgroundColor: LIGHT_PAPER_BACKGROUND,
      theme: 'emerald',
    });

    expect(resolveStartupAppearance({ interface: { colorModePref: 'dark', themeAccent: 'soil' } })).toMatchObject({
      colorMode: 'dark',
      colorScheme: 'dark',
      backgroundColor: DARK_PAPER_BACKGROUND,
      theme: 'soil',
      userTheme: 'soil',
    });
    expect(DARK_PAPER_BACKGROUND).toBe('#161513');

    // schedule boundaries: 07:00-18:59 -> light, 19:00-06:59 -> dark
    expect(resolveStartupAppearance({ interface: { colorModePref: 'schedule' } }, new Date('2026-04-23T06:59:00')).colorMode).toBe('dark');
    expect(resolveStartupAppearance({ interface: { colorModePref: 'schedule' } }, new Date('2026-04-23T07:00:00')).colorMode).toBe('light');
    expect(resolveStartupAppearance({ interface: { colorModePref: 'schedule' } }, new Date('2026-04-23T18:59:00')).colorMode).toBe('light');
    expect(resolveStartupAppearance({ interface: { colorModePref: 'schedule' } }, new Date('2026-04-23T19:00:00')).colorMode).toBe('dark');

    // system follows OS preference
    expect(resolveStartupAppearance({ interface: { colorModePref: 'system' } }, new Date('2026-04-23T12:00:00'), true).colorMode).toBe('dark');
    expect(resolveStartupAppearance({ interface: { colorModePref: 'system' } }, new Date('2026-04-23T12:00:00'), false).colorMode).toBe('light');
  });

  it('resolves all 6 time-of-day rhythm theme accents when themeTimeAuto is enabled', async () => {
    const { resolveStartupAppearance, resolveThemeAccentByTime } = await import('./startupTheme');

    expect(resolveThemeAccentByTime(new Date('2026-04-23T03:00:00'))).toBe('mist');
    expect(resolveThemeAccentByTime(new Date('2026-04-23T07:00:00'))).toBe('sunrise');
    expect(resolveThemeAccentByTime(new Date('2026-04-23T11:30:00'))).toBe('sky');
    expect(resolveThemeAccentByTime(new Date('2026-04-23T14:00:00'))).toBe('emerald');
    expect(resolveThemeAccentByTime(new Date('2026-04-23T17:30:00'))).toBe('sunset');
    expect(resolveThemeAccentByTime(new Date('2026-04-23T20:30:00'))).toBe('soil');

    const timeAutoSnapshot = resolveStartupAppearance(
      { interface: { colorModePref: 'dark', themeAccent: 'emerald', themeTimeAuto: true } },
      new Date('2026-04-23T21:15:00'),
    );
    expect(timeAutoSnapshot.theme).toBe('soil');
    expect(timeAutoSnapshot.themePref).toBe('time');
    expect(timeAutoSnapshot.backgroundColor).toBe('#161513');
  });

  it('migrates legacy general.theme dark/system/auto values into interface appearance defaults', async () => {
    const { resolveStartupAppearance } = await import('./startupTheme');

    const legacyDark = resolveStartupAppearance({ general: { theme: 'dark' } });
    expect(legacyDark.colorModePref).toBe('dark');
    expect(legacyDark.colorMode).toBe('dark');
    expect(legacyDark.backgroundColor).toBe('#161513');

    const legacySystem = resolveStartupAppearance({ general: { theme: 'system' } }, new Date('2026-04-23T12:00:00'), true);
    expect(legacySystem.colorModePref).toBe('system');
    expect(legacySystem.colorMode).toBe('dark');

    const legacyAuto = resolveStartupAppearance({ general: { theme: 'auto' } }, new Date('2026-04-23T10:00:00'));
    expect(legacyAuto.themeTimeAuto).toBe(true);
    expect(legacyAuto.themePref).toBe('time');
    expect(legacyAuto.theme).toBe('sunrise');
  });

  it('defines dark warm-charcoal anti-flash splash styling and attribute sync in index.html', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const html = readFileSync('index.html', 'utf8');
    const bootJs = readFileSync('public/lm-boot.js', 'utf8');

    expect(html).toContain("html[data-color-mode='dark']");
    expect(html).toContain('#161513');
    expect(html).toContain('#ECEAE6');
    expect(html).toContain('<script src="./lm-boot.js"></script>');
    expect(bootJs).toContain("setAttribute('data-color-mode'");
  });

  it('T13-06: guarantees >= 4.5:1 primary solid button contrast in light mode across all themes', async () => {
    const { PAPER_ACCENT_TOKENS } = await import('./startupTheme');
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const figmaTokensCss = readFileSync('src/styles/figma-tokens.css', 'utf8');

    const luminance = (hex: string) => {
      const [r, g, b] = hex
        .slice(1)
        .match(/../g)!
        .map((part) => {
          const channel = parseInt(part, 16) / 255;
          return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
        });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (fg: string, bg: string) => {
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    for (const themeName of ['mist', 'sunrise', 'sky', 'emerald', 'sunset', 'soil'] as const) {
      const token = PAPER_ACCENT_TOKENS.light[themeName];
      expect(contrast(token.onAccent, token.accent)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token.onAccent, token.hover)).toBeGreaterThanOrEqual(4.5);
    }

    expect(figmaTokensCss).toContain("[data-theme='sunrise']");
    expect(figmaTokensCss).toContain("[data-theme='sky']");
    expect(figmaTokensCss).toContain('--lm-ds-theme-on-base: #1A140C;');
  });

  it('rejects Object.prototype keys in isResolvedThemeMode and safely falls back to emerald', () => {
    const prototypeKeys = ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty'] as const;
    const validThemes = ['emerald', 'sunrise', 'mist', 'sky', 'sunset', 'soil'] as const;

    for (const theme of validThemes) {
      expect(isResolvedThemeMode(theme)).toBe(true);
    }

    for (const key of prototypeKeys) {
      expect(isResolvedThemeMode(key)).toBe(false);

      const legacySnapshot = buildStartupThemeSnapshot(
        key as unknown as Parameters<typeof buildStartupThemeSnapshot>[0],
        new Date('2026-04-23T15:00:00'),
      );
      expect(legacySnapshot.userTheme).toBe('emerald');
      expect(legacySnapshot.theme).toBe('emerald');

      const fromGeneral = resolveStartupAppearance({
        general: { theme: key as unknown as 'emerald' },
      });
      expect(fromGeneral.themeAccent).toBe('emerald');
      expect(fromGeneral.theme).toBe('emerald');
      expect(fromGeneral.userTheme).toBe('emerald');

      const fromInterface = resolveStartupAppearance({
        interface: { themeAccent: key as unknown as 'emerald' },
      });
      expect(fromInterface.themeAccent).toBe('emerald');
      expect(fromInterface.theme).toBe('emerald');
      expect(fromInterface.userTheme).toBe('emerald');

      const fromBoth = resolveStartupAppearance({
        general: { theme: key as unknown as 'emerald' },
        interface: { themeAccent: key as unknown as 'emerald' },
      });
      expect(fromBoth.themeAccent).toBe('emerald');
      expect(fromBoth.theme).toBe('emerald');
      expect(fromBoth.userTheme).toBe('emerald');
    }
  });
});
