import type React from 'react';
import type { ThemeMode } from '../../context/ThemeContext';

export type ExportColorMode = 'light' | 'dark';

export const VALID_EXPORT_THEMES: readonly ThemeMode[] = [
  'mist',
  'sunrise',
  'sky',
  'emerald',
  'sunset',
  'soil',
] as const;

export interface ExportPalette {
  theme: ThemeMode;
  colorMode: ExportColorMode;
  bg: string;
  surface: string;
  surfaceSubtle: string;
  surfaceElevated: string;
  fill: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  line: string;
  lineStrong: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  accentLine: string;
  onAccent: string;
  heroGlowStart: string;
  heroGlowMid: string;
  heroDateColor: string;
  sleepDurationColor: string;
  sleepUnitColor: string;
  chartColors: [string, string, string, string, string, string];
  barLowFill: string;
  heatBg: [string, string, string, string, string];
  heatBorder: [string, string, string, string, string];
  heatText: [string, string, string, string, string];
  heatOutBg: string;
  danger: string;
  dangerSoft: string;
  dangerLine: string;
  areaGradientStart: string;
  areaGradientEnd: string;
  avgLineOpacity: number;
  palmOpacity: number;
  paperNoiseOpacity: number;
}

interface RawRgb {
  r: number;
  g: number;
  b: number;
}

const parseHexRgb = (hex: string): RawRgb => {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  const value = parseInt(clean.slice(0, 6), 16);
  if (!Number.isFinite(value)) {
    return { r: 42, g: 136, b: 81 };
  }
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
};

const toHex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

export const mixHex = (hexA: string, hexB: string, weightA: number): string => {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  const wa = Math.max(0, Math.min(1, weightA));
  const wb = 1 - wa;
  return `#${toHex(a.r * wa + b.r * wb)}${toHex(a.g * wa + b.g * wb)}${toHex(a.b * wa + b.b * wb)}`;
};

export const hexToRgba = (hex: string, alpha: number): string => {
  const { r, g, b } = parseHexRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
};

/**
 * 深色模式下提亮用户自定义任务颜色圆点，等价于原型 color-mix(in srgb, hex 78%, #ffffff)，
 * 但直接输出纯 hex，彻底避免 html2canvas 解析 color(srgb ...) 失败。
 */
export const resolveExportDotColor = (rawColor: string | undefined, colorMode: ExportColorMode, fallbackHex: string): string => {
  const candidate = rawColor?.trim() ?? '';
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(candidate)) {
    return colorMode === 'dark' ? mixHex(fallbackHex, '#FFFFFF', 0.78) : fallbackHex;
  }
  return colorMode === 'dark' ? mixHex(candidate, '#FFFFFF', 0.78) : candidate;
};

interface ThemeAccentSpec {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  accentLine: string;
  onAccent: string;
  chartC2: string;
  chartC3: string;
  chartC4: string;
  chartC5: string;
  chartC6: string;
}

const LIGHT_BASE = {
  bg: '#FBF9F6',
  surface: '#FFFFFF',
  surfaceSubtle: '#F4F1EC',
  surfaceElevated: '#FFFFFF',
  fill: 'rgba(27, 28, 26, 0.06)',
  text: '#1B1C1A',
  textSecondary: 'rgba(27, 28, 26, 0.68)',
  textTertiary: 'rgba(27, 28, 26, 0.62)',
  textSecondaryHex: '#626260',
  line: 'rgba(27, 28, 26, 0.09)',
  lineStrong: 'rgba(27, 28, 26, 0.16)',
  heatOutBg: 'rgba(27, 28, 26, 0.025)',
  danger: '#B83A2E',
  dangerSoft: '#FDF0EE',
  dangerLine: 'rgba(198, 69, 56, 0.28)',
} as const;

const DARK_BASE = {
  bg: '#161513',
  surface: '#1E1C1A',
  surfaceSubtle: '#272522',
  surfaceElevated: '#2E2B27',
  fill: 'rgba(244, 240, 234, 0.09)',
  text: '#EDE9E2',
  textSecondary: 'rgba(237, 233, 226, 0.72)',
  textTertiary: 'rgba(237, 233, 226, 0.58)',
  textSecondaryHex: '#B0ABA4',
  line: 'rgba(244, 240, 234, 0.095)',
  lineStrong: 'rgba(244, 240, 234, 0.18)',
  heatOutBg: 'rgba(244, 240, 234, 0.025)',
  danger: '#F57C73',
  dangerSoft: 'rgba(245, 124, 115, 0.14)',
  dangerLine: 'rgba(240, 106, 96, 0.34)',
} as const;

const LIGHT_THEME_SPECS: Record<ThemeMode, ThemeAccentSpec> = {
  emerald: {
    accent: '#247A48',
    accentStrong: '#1E6B3F',
    accentSoft: '#EAF6EE',
    accentLine: '#9FDAB3',
    onAccent: '#FFFFFF',
    chartC2: '#7A8B74',
    chartC3: '#B08963',
    chartC4: '#567D9C',
    chartC5: '#8F7BA8',
    chartC6: '#C07A58',
  },
  sunrise: {
    accent: '#D98B16',
    accentStrong: '#9A5E06',
    accentSoft: 'rgba(217, 139, 22, 0.12)',
    accentLine: 'rgba(217, 139, 22, 0.44)',
    onAccent: '#1A140C',
    chartC2: '#8D8B6B',
    chartC3: '#5B8272',
    chartC4: '#657C9C',
    chartC5: '#A86B5C',
    chartC6: '#7D739B',
  },
  sunset: {
    accent: '#7950C9',
    accentStrong: '#5A389F',
    accentSoft: 'rgba(121, 80, 201, 0.11)',
    accentLine: 'rgba(121, 80, 201, 0.40)',
    onAccent: '#FFFFFF',
    chartC2: '#5D879E',
    chartC3: '#7F9478',
    chartC4: '#B58468',
    chartC5: '#A4708F',
    chartC6: '#6F7C8C',
  },
  mist: {
    accent: '#5E6C7D',
    accentStrong: '#434F5E',
    accentSoft: 'rgba(94, 108, 125, 0.12)',
    accentLine: 'rgba(94, 108, 125, 0.40)',
    onAccent: '#FFFFFF',
    chartC2: '#768F7F',
    chartC3: '#A68D73',
    chartC4: '#6A84A3',
    chartC5: '#8E7F9C',
    chartC6: '#B07F72',
  },
  sky: {
    accent: '#3E96E8',
    accentStrong: '#1D68B8',
    accentSoft: 'rgba(62, 150, 232, 0.11)',
    accentLine: 'rgba(62, 150, 232, 0.38)',
    onAccent: '#0D1C2E',
    chartC2: '#589C88',
    chartC3: '#C29A6B',
    chartC4: '#877EC2',
    chartC5: '#6C8AA3',
    chartC6: '#CC8672',
  },
  soil: {
    accent: '#8C5A3C',
    accentStrong: '#6E432A',
    accentSoft: 'rgba(140, 90, 60, 0.12)',
    accentLine: 'rgba(140, 90, 60, 0.42)',
    onAccent: '#FFFFFF',
    chartC2: '#6C8775',
    chartC3: '#5F7F99',
    chartC4: '#B58D52',
    chartC5: '#87759C',
    chartC6: '#767D85',
  },
};

const DARK_THEME_SPECS: Record<ThemeMode, ThemeAccentSpec> = {
  emerald: {
    accent: '#277B49',
    accentStrong: '#6FD497',
    accentSoft: 'rgba(46, 140, 84, 0.18)',
    accentLine: 'rgba(111, 212, 151, 0.42)',
    onAccent: '#FFFFFF',
    chartC2: '#98B38F',
    chartC3: '#D6AE85',
    chartC4: '#7FA9CC',
    chartC5: '#B39FD1',
    chartC6: '#DF9A78',
  },
  sunrise: {
    accent: '#D98D1A',
    accentStrong: '#F2BF66',
    accentSoft: 'rgba(217, 141, 26, 0.17)',
    accentLine: 'rgba(242, 191, 102, 0.44)',
    onAccent: '#1A140C',
    chartC2: '#B5B38D',
    chartC3: '#7FB39F',
    chartC4: '#8CA6CC',
    chartC5: '#D49383',
    chartC6: '#A89DC9',
  },
  sunset: {
    accent: '#7E54CF',
    accentStrong: '#BFA6F5',
    accentSoft: 'rgba(126, 84, 207, 0.19)',
    accentLine: 'rgba(191, 166, 245, 0.44)',
    onAccent: '#FFFFFF',
    chartC2: '#82B0C9',
    chartC3: '#A2BA9A',
    chartC4: '#DBAB8E',
    chartC5: '#CF99B8',
    chartC6: '#98A6B8',
  },
  mist: {
    accent: '#879AB0',
    accentStrong: '#B2C4D8',
    accentSoft: 'rgba(135, 154, 176, 0.19)',
    accentLine: 'rgba(178, 196, 216, 0.42)',
    onAccent: '#14171A',
    chartC2: '#99B8A5',
    chartC3: '#CCB296',
    chartC4: '#90ADD1',
    chartC5: '#B5A4C7',
    chartC6: '#D6A496',
  },
  sky: {
    accent: '#74B9F7',
    accentStrong: '#9FD0FC',
    accentSoft: 'rgba(116, 185, 247, 0.16)',
    accentLine: 'rgba(159, 208, 252, 0.40)',
    onAccent: '#0D1C2E',
    chartC2: '#84C9B2',
    chartC3: '#DEC095',
    chartC4: '#B5A9E6',
    chartC5: '#97B5CC',
    chartC6: '#E8A792',
  },
  soil: {
    accent: '#C48760',
    accentStrong: '#E3B391',
    accentSoft: 'rgba(196, 135, 96, 0.18)',
    accentLine: 'rgba(227, 179, 145, 0.44)',
    onAccent: '#1A120D',
    chartC2: '#8EB59B',
    chartC3: '#86ACC9',
    chartC4: '#D9B477',
    chartC5: '#AFA0C9',
    chartC6: '#9EA7B0',
  },
};

export const resolveExportTheme = (propTheme?: string, contextTheme?: ThemeMode): ThemeMode => {
  if (propTheme && (VALID_EXPORT_THEMES as readonly string[]).includes(propTheme)) {
    return propTheme as ThemeMode;
  }
  if (contextTheme && (VALID_EXPORT_THEMES as readonly string[]).includes(contextTheme)) {
    return contextTheme;
  }
  return 'emerald';
};

export const resolveExportColorMode = (
  propColorMode?: ExportColorMode,
  contextIsDark?: boolean,
): ExportColorMode => {
  if (propColorMode === 'dark' || propColorMode === 'light') {
    return propColorMode;
  }
  if (typeof contextIsDark === 'boolean') {
    return contextIsDark ? 'dark' : 'light';
  }
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-color-mode') === 'dark') {
    return 'dark';
  }
  return 'light';
};

export const getExportPalette = (
  theme: ThemeMode,
  colorMode: ExportColorMode,
): ExportPalette => {
  const safeTheme = resolveExportTheme(theme);
  const isDark = colorMode === 'dark';
  const base = isDark ? DARK_BASE : LIGHT_BASE;
  const spec = isDark ? DARK_THEME_SPECS[safeTheme] : LIGHT_THEME_SPECS[safeTheme];

  const useStrongLightAccent = !isDark && (safeTheme === 'sunrise' || safeTheme === 'sky');
  const heroDateColor = isDark || useStrongLightAccent ? spec.accentStrong : spec.accent;
  const sleepDurationColor = isDark || useStrongLightAccent ? spec.accentStrong : spec.accent;
  const sleepUnitColor = isDark
    ? mixHex(spec.accentStrong, base.textSecondaryHex, 0.82)
    : mixHex(useStrongLightAccent ? spec.accentStrong : spec.accent, base.textSecondaryHex, 0.72);
  const barLowFill = isDark
    ? (spec.onAccent !== '#FFFFFF'
      ? mixHex(spec.accent, base.surface, 0.66)
      : mixHex(spec.accent, base.textSecondaryHex, 0.55))
    : mixHex(spec.accent, base.surface, 0.44);
  const heat3Bg = isDark && spec.onAccent !== '#FFFFFF'
    ? mixHex(spec.accent, base.surface, 0.48)
    : mixHex(spec.accent, base.surface, 0.62);
  const heat3Text = !isDark || spec.onAccent !== '#FFFFFF'
    ? base.text
    : spec.onAccent;

  return {
    theme: safeTheme,
    colorMode,
    bg: base.bg,
    surface: base.surface,
    surfaceSubtle: base.surfaceSubtle,
    surfaceElevated: base.surfaceElevated,
    fill: base.fill,
    text: base.text,
    textSecondary: base.textSecondary,
    textTertiary: base.textTertiary,
    line: base.line,
    lineStrong: base.lineStrong,
    accent: spec.accent,
    accentStrong: spec.accentStrong,
    accentSoft: spec.accentSoft,
    accentLine: spec.accentLine,
    onAccent: spec.onAccent,
    heroGlowStart: hexToRgba(spec.accent, isDark ? 0.13 : 0.09),
    heroGlowMid: hexToRgba(spec.accent, isDark ? 0.04 : 0.028),
    heroDateColor,
    sleepDurationColor,
    sleepUnitColor,
    chartColors: [
      spec.accent,
      spec.chartC2,
      spec.chartC3,
      spec.chartC4,
      spec.chartC5,
      spec.chartC6,
    ],
    barLowFill,
    heatBg: [
      base.surface,
      mixHex(spec.accent, base.surface, 0.16),
      mixHex(spec.accent, base.surface, 0.34),
      heat3Bg,
      spec.accent,
    ],
    heatBorder: [
      base.line,
      hexToRgba(spec.accent, 0.26),
      hexToRgba(spec.accent, 0.44),
      hexToRgba(spec.accent, 0.7),
      spec.accent,
    ],
    heatText: [
      base.text,
      base.text,
      base.text,
      heat3Text,
      spec.onAccent,
    ],
    heatOutBg: base.heatOutBg,
    danger: base.danger,
    dangerSoft: base.dangerSoft,
    dangerLine: base.dangerLine,
    areaGradientStart: hexToRgba(spec.accent, 0.22),
    areaGradientEnd: hexToRgba(spec.accent, 0.01),
    avgLineOpacity: isDark ? 0.72 : 0.65,
    palmOpacity: isDark ? 0.14 : 0.16,
    paperNoiseOpacity: isDark ? 0.016 : 0.022,
  };
};

export const buildExportRootCssVars = (palette: ExportPalette): React.CSSProperties => ({
  '--lm-export-bg': palette.bg,
  '--lm-export-surface': palette.surface,
  '--lm-export-surface-subtle': palette.surfaceSubtle,
  '--lm-export-surface-elevated': palette.surfaceElevated,
  '--lm-export-fill': palette.fill,
  '--lm-export-text': palette.text,
  '--lm-export-text-secondary': palette.textSecondary,
  '--lm-export-text-tertiary': palette.textTertiary,
  '--lm-export-line': palette.line,
  '--lm-export-line-strong': palette.lineStrong,
  '--lm-export-accent': palette.accent,
  '--lm-export-accent-strong': palette.accentStrong,
  '--lm-export-accent-soft': palette.accentSoft,
  '--lm-export-accent-line': palette.accentLine,
  '--lm-export-on-accent': palette.onAccent,
  '--lm-export-hero-glow-start': palette.heroGlowStart,
  '--lm-export-hero-glow-mid': palette.heroGlowMid,
  '--lm-export-hero-date-color': palette.heroDateColor,
  '--lm-export-sleep-duration-color': palette.sleepDurationColor,
  '--lm-export-sleep-unit-color': palette.sleepUnitColor,
  '--lm-export-heat-out-bg': palette.heatOutBg,
  '--lm-export-danger': palette.danger,
  '--lm-export-danger-soft': palette.dangerSoft,
  '--lm-export-danger-line': palette.dangerLine,
  '--lm-export-palm-opacity': String(palette.palmOpacity),
} as React.CSSProperties);
