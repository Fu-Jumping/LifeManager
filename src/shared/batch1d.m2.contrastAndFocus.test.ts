import { describe, expect, it } from 'vitest';
import { PAPER_ACCENT_TOKENS } from './startupTheme';
import type { ResolvedColorMode, ResolvedThemeMode } from '../types';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => typeof import('node:fs');
  }
).getBuiltinModule('fs');

const nodePath = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'path') => typeof import('node:path');
  }
).getBuiltinModule('path');

const ROOT = nodePath.resolve('.');
const readRepoFile = (relPath: string): string =>
  nodeFs.readFileSync(nodePath.join(ROOT, relPath), 'utf8');

type RGB = [number, number, number];

const parseHex = (hex: string): RGB => {
  const clean = hex.trim().replace('#', '');
  const expanded = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean;
  return [
    parseInt(expanded.slice(0, 2), 16),
    parseInt(expanded.slice(2, 4), 16),
    parseInt(expanded.slice(4, 6), 16),
  ];
};

const parseCssColor = (value: string, backdropHex: string): RGB => {
  const trimmed = value.trim();
  if (trimmed.startsWith('#')) {
    return parseHex(trimmed);
  }
  const rgbaMatch = trimmed.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/i);
  if (!rgbaMatch) {
    throw new Error(`Unsupported color literal: ${value}`);
  }
  const r = Number(rgbaMatch[1]);
  const g = Number(rgbaMatch[2]);
  const b = Number(rgbaMatch[3]);
  const alpha = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
  if (alpha >= 1) return [r, g, b];
  const [br, bg, bb] = parseHex(backdropHex);
  return [
    r * alpha + br * (1 - alpha),
    g * alpha + bg * (1 - alpha),
    b * alpha + bb * (1 - alpha),
  ];
};

const relLuminance = ([r, g, b]: RGB): number => {
  const channel = (v: number) => {
    const srgb = v / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

const contrastRatio = (fg: RGB, bg: RGB): number => {
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

const extractCssBlockVars = (css: string, selectorRegex: RegExp): Record<string, string> => {
  const match = css.match(selectorRegex);
  if (!match) {
    throw new Error(`Selector not found: ${selectorRegex}`);
  }
  const vars: Record<string, string> = {};
  for (const decl of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[decl[1]] = decl[2].trim();
  }
  return vars;
};

describe('Batch 1D M2 — AUD-018 WCAG AA Contrast & AUD-067 Focus Indicators', () => {
  const themes: ResolvedThemeMode[] = ['emerald', 'sunrise', 'sky', 'sunset', 'mist', 'soil'];
  const modes: ResolvedColorMode[] = ['light', 'dark'];

  it('AUD-018: tertiary text achieves >= 4.5:1 across all light and dark paper surfaces', () => {
    const paperCss = readRepoFile('src/styles/paper.css');
    const figmaTokensCss = readRepoFile('src/styles/figma-tokens.css');

    const lightRootVars = extractCssBlockVars(paperCss, /:root\s*\{([\s\S]*?)\}/);
    const darkRootVars = extractCssBlockVars(paperCss, /html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]\s*\{([\s\S]*?)\}/);

    for (const bg of ['#FFFFFF', '#FBF9F6', '#F6F3EE']) {
      const fg = parseCssColor(lightRootVars['--lm-paper-text-tertiary'], bg);
      expect(contrastRatio(fg, parseHex(bg)), `light tertiary on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }

    for (const bg of ['#161513', '#1E1C1A', '#252320', '#2E2B27']) {
      const fg = parseCssColor(darkRootVars['--lm-paper-text-tertiary'], bg);
      expect(contrastRatio(fg, parseHex(bg)), `dark tertiary on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }

    const dsLightVars = extractCssBlockVars(figmaTokensCss, /:root\s*\{([\s\S]*?)\}/);
    expect(contrastRatio(parseCssColor(dsLightVars['--lm-ds-label-tertiary'], '#F6F3EE'), parseHex('#F6F3EE'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex(lightRootVars['--lm-paper-warn-strong']), parseHex(lightRootVars['--lm-paper-warn-soft']))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex(lightRootVars['--lm-paper-warn-strong']), parseHex(lightRootVars['--lm-paper-bg']))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex(dsLightVars['--lm-ds-warning-7']), parseHex('#FDF8EA'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex(dsLightVars['--lm-ds-warning-7']), parseHex('#FFFFFF'))).toBeGreaterThanOrEqual(4.5);
  });

  it('AUD-018: all 6 themes x 2 modes solid primary & hover buttons achieve >= 4.5:1 in both startupTheme.ts and paper.css', () => {
    const paperCss = readRepoFile('src/styles/paper.css');
    const lightRootVars = extractCssBlockVars(paperCss, /:root\s*\{([\s\S]*?)\}/);
    const darkRootVars = extractCssBlockVars(paperCss, /html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]\s*\{([\s\S]*?)\}/);

    const readThemeVarsFromCss = (mode: ResolvedColorMode, theme: ResolvedThemeMode): Record<string, string> => {
      if (theme === 'emerald') {
        return mode === 'light' ? lightRootVars : darkRootVars;
      }
      const regex = mode === 'light'
        ? new RegExp(`\\[data-theme='${theme}'\\]\\s*\\{([\\s\\S]*?)\\}`)
        : new RegExp(`html\\[data-color-mode='dark'\\]\\[data-theme='${theme}'\\][^{]*\\{([\\s\\S]*?)\\}`);
      return extractCssBlockVars(paperCss, regex);
    };

    for (const mode of modes) {
      for (const theme of themes) {
        const token = PAPER_ACCENT_TOKENS[mode][theme];
        expect(
          contrastRatio(parseHex(token.onAccent), parseHex(token.accent)),
          `startupTheme ${mode}/${theme} accent`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(parseHex(token.onAccent), parseHex(token.hover)),
          `startupTheme ${mode}/${theme} hover`,
        ).toBeGreaterThanOrEqual(4.5);

        const cssVars = readThemeVarsFromCss(mode, theme);
        const accent = cssVars['--lm-paper-accent'];
        const hover = cssVars['--lm-paper-accent-hover'];
        const onAccent = cssVars['--lm-paper-on-accent'] ?? (mode === 'light' ? lightRootVars['--lm-paper-on-accent'] : darkRootVars['--lm-paper-on-accent']);

        expect(accent, `paper.css ${mode}/${theme} --lm-paper-accent`).toBe(token.accent);
        expect(hover, `paper.css ${mode}/${theme} --lm-paper-accent-hover`).toBe(token.hover);
        expect(onAccent, `paper.css ${mode}/${theme} --lm-paper-on-accent`).toBe(token.onAccent);
        expect(contrastRatio(parseHex(onAccent), parseHex(accent))).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(parseHex(onAccent), parseHex(hover))).toBeGreaterThanOrEqual(4.5);

        if (mode === 'light' && theme === 'sunrise') {
          expect(cssVars['--lm-paper-accent-strong']?.toUpperCase()).toBe('#945A07');
          expect(
            contrastRatio(parseHex(cssVars['--lm-paper-accent-strong']), parseHex('#FAF0E0')),
            'light/sunrise --lm-paper-accent-strong (#945A07) on #FAF0E0',
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('AUD-018: settings-paper.css day-stop beads and PaperModal/paper-overlays hover states meet WCAG AA contrast', () => {
    const settingsCss = readRepoFile('src/components/settings/settings-paper.css');
    const paperModalCss = readRepoFile('src/components/paper/PaperModal.css');
    const overlaysCss = readRepoFile('src/styles/paper-overlays.css');

    // Sunrise bead uses dark text (#1A140C on #D98B16 = 6.66:1), sky uses #1E6FB8, emerald uses #247D4A / dark #287E4B
    expect(settingsCss).toMatch(/\.day-stop__bead\[data-dot='sunrise'\]\s*\{[^}]*color:\s*#1A140C\s*;/);
    expect(settingsCss).toMatch(/\.day-stop__bead\[data-dot='sky'\]\s*\{[^}]*background:\s*#1E6FB8\s*;\s*color:\s*#FFFFFF\s*;/);
    expect(settingsCss).toMatch(/\.day-stop__bead\[data-dot='emerald'\]\s*\{[^}]*background:\s*#247D4A\s*;\s*color:\s*#FFFFFF\s*;/);
    expect(settingsCss).toMatch(/html\[data-color-mode='dark'\]\s+\.day-stop__bead\[data-dot='emerald'\]\s*\{[^}]*background:\s*#287E4B\s*;\s*color:\s*#FFFFFF\s*;/);

    expect(contrastRatio(parseHex('#1A140C'), parseHex('#D98B16'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex('#FFFFFF'), parseHex('#1E6FB8'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex('#FFFFFF'), parseHex('#247D4A'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseHex('#FFFFFF'), parseHex('#287E4B'))).toBeGreaterThanOrEqual(4.5);

    // Hover and primary button contrast alignment in modal/overlay CSS
    expect(paperModalCss).not.toMatch(/\.ant-btn-default:hover[\s\S]*?color:\s*var\(--lm-paper-accent\)\s*!important/);
    expect(overlaysCss).not.toMatch(/\.lm-global-ai-float\.ant-float-btn:hover[\s\S]*?color:\s*var\(--lm-paper-accent\)/);
    expect(overlaysCss).toContain('var(--lm-paper-on-accent');
  });

  it('AUD-067: AI workbench focus ring uses high-contrast --lm-paper-accent-strong (>= 3:1 across all 12 modes/themes) and :focus-visible keeps visible outline', () => {
    const tokensCss = readRepoFile('src/styles/ai-workbench-tokens.css');
    const paperCss = readRepoFile('src/styles/paper.css');
    const lightRootVars = extractCssBlockVars(paperCss, /:root\s*\{([\s\S]*?)\}/);
    const darkRootVars = extractCssBlockVars(paperCss, /html\[data-color-mode='dark'\],\s*body\[data-color-mode='dark'\]\s*\{([\s\S]*?)\}/);

    expect(tokensCss).toContain('--awb-focus-ring: 0 0 0 2px var(--lm-paper-accent-strong);');

    for (const mode of modes) {
      const bg = mode === 'light' ? '#FBF9F6' : '#161513';
      for (const theme of themes) {
        const vars = theme === 'emerald'
          ? (mode === 'light' ? lightRootVars : darkRootVars)
          : extractCssBlockVars(
              paperCss,
              mode === 'light'
                ? new RegExp(`\\[data-theme='${theme}'\\]\\s*\\{([\\s\\S]*?)\\}`)
                : new RegExp(`html\\[data-color-mode='dark'\\]\\[data-theme='${theme}'\\][^{]*\\{([\\s\\S]*?)\\}`),
            );
        const strongColor = vars['--lm-paper-accent-strong'];
        expect(contrastRatio(parseHex(strongColor), parseHex(bg)), `focus ring ${mode}/${theme}`).toBeGreaterThanOrEqual(3);
      }
    }

    for (const cssPath of [
      'src/components/AIAssistant/aiAssistantClarificationDock.css',
      'src/components/AIAssistant/chatRichContent.css',
      'src/pages/AIAssistant/index.css',
    ]) {
      const css = readRepoFile(cssPath);
      expect(css, `${cssPath} must not pair outline: none with --awb-focus-ring`).not.toMatch(/outline:\s*none;\s*box-shadow:\s*var\(--awb-focus-ring\)/);
      expect(css, `${cssPath} must provide visible :focus-visible outline`).toMatch(/:focus-visible[\s\S]*?outline:\s*2px solid/);
    }
  });
});
