import type { ResolvedColorMode, ResolvedThemeMode } from '@/shared/desktopCore';

/**
 * 青竹移动端「纸面」视觉令牌。
 * 所有色值 1:1 对齐桌面端 `src/styles/paper.css` 与 `src/styles/figma-tokens.css`。
 */
export interface PaperAccentPalette {
  accent: string;
  accentStrong: string;
  accentHover: string;
  accentSoft: string;
  accentLine: string;
  onAccent: string;
  chartC2: string;
  chartC3: string;
  chartC4: string;
  chartC5: string;
  chartC6: string;
}

export interface PaperThemeTokens extends PaperAccentPalette {
  colorMode: ResolvedColorMode;
  themeMode: ResolvedThemeMode;
  bg: string;
  surface: string;
  surfaceSubtle: string;
  surfaceElevated: string;
  surfaceHover: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  textInverse: string;
  fill: string;
  line: string;
  lineStrong: string;
  danger: string;
  dangerStrong: string;
  dangerSoft: string;
  warn: string;
  warnStrong: string;
  warnSoft: string;
  info: string;
  infoSoft: string;
  radiusSm: number;
  radiusMd: number;
  radiusLg: number;
  radiusPill: number;
  space1: number;
  space2: number;
  space3: number;
  space4: number;
  space6: number;
  space8: number;
}

export const PAPER_THEME_LABELS: Readonly<Record<ResolvedThemeMode, string>> = {
  emerald: '青竹翠绿',
  sunrise: '晨曦琥珀',
  sunset: '暮色藤紫',
  mist: '青岚雾灰',
  sky: '晴空苍青',
  soil: '暖陶沃土',
};

const LIGHT_ACCENTS: Record<ResolvedThemeMode, PaperAccentPalette> = {
  emerald: {
    accent: '#247D4A',
    accentStrong: '#1A5C36',
    accentHover: '#1E6B3F',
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
    accentStrong: '#945A07',
    accentHover: '#E39B28',
    accentSoft: 'rgba(217, 139, 22, 0.13)',
    accentLine: 'rgba(217, 139, 22, 0.46)',
    onAccent: '#1A140C',
    chartC2: '#8D8B6B',
    chartC3: '#5B8272',
    chartC4: '#657C9C',
    chartC5: '#A86B5C',
    chartC6: '#7D739B',
  },
  sunset: {
    accent: '#7950C9',
    accentStrong: '#5E3AA8',
    accentHover: '#5E3AA8',
    accentSoft: 'rgba(121, 80, 201, 0.12)',
    accentLine: 'rgba(121, 80, 201, 0.42)',
    onAccent: '#FFFFFF',
    chartC2: '#5D879E',
    chartC3: '#7F9478',
    chartC4: '#B58468',
    chartC5: '#A4708F',
    chartC6: '#6F7C8C',
  },
  mist: {
    accent: '#5E6C7D',
    accentStrong: '#465261',
    accentHover: '#465261',
    accentSoft: 'rgba(94, 108, 125, 0.13)',
    accentLine: 'rgba(94, 108, 125, 0.42)',
    onAccent: '#FFFFFF',
    chartC2: '#768F7F',
    chartC3: '#A68D73',
    chartC4: '#6A84A3',
    chartC5: '#8E7F9C',
    chartC6: '#B07F72',
  },
  sky: {
    accent: '#1E6FB8',
    accentStrong: '#154F87',
    accentHover: '#1A5FA1',
    accentSoft: 'rgba(30, 111, 184, 0.11)',
    accentLine: 'rgba(30, 111, 184, 0.38)',
    onAccent: '#FFFFFF',
    chartC2: '#589C88',
    chartC3: '#C29A6B',
    chartC4: '#877EC2',
    chartC5: '#6C8AA3',
    chartC6: '#CC8672',
  },
  soil: {
    accent: '#8C5A3C',
    accentStrong: '#6E432A',
    accentHover: '#6E432A',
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

const DARK_ACCENTS: Record<ResolvedThemeMode, PaperAccentPalette> = {
  emerald: {
    accent: '#287E4B',
    accentStrong: '#6FD497',
    accentHover: '#226D41',
    accentSoft: 'rgba(40, 126, 75, 0.18)',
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
    accentHover: '#E59C2A',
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
    accentHover: '#6F46BD',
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
    accentHover: '#96A9BF',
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
    accentHover: '#8AC5F9',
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
    accentHover: '#D1966F',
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

export function resolvePaperThemeTokens(
  colorMode: ResolvedColorMode,
  themeMode: ResolvedThemeMode,
): PaperThemeTokens {
  const accentSet = colorMode === 'dark' ? DARK_ACCENTS[themeMode] : LIGHT_ACCENTS[themeMode];

  if (colorMode === 'dark') {
    return {
      colorMode,
      themeMode,
      ...accentSet,
      bg: '#161513',
      surface: '#1E1C1A',
      surfaceSubtle: '#252320',
      surfaceElevated: '#2E2B27',
      surfaceHover: '#2E2B27',
      text: '#ECEAE6',
      textSecondary: 'rgba(236, 234, 230, 0.72)',
      textTertiary: 'rgba(236, 234, 230, 0.64)',
      textInverse: '#FFFFFF',
      fill: 'rgba(244, 240, 234, 0.085)',
      line: 'rgba(244, 240, 234, 0.095)',
      lineStrong: 'rgba(244, 240, 234, 0.18)',
      danger: '#F06A60',
      dangerStrong: '#F58B82',
      dangerSoft: 'rgba(240, 106, 96, 0.14)',
      warn: '#F0A737',
      warnStrong: '#F7C167',
      warnSoft: 'rgba(240, 167, 55, 0.15)',
      info: '#74B9F7',
      infoSoft: 'rgba(116, 185, 247, 0.16)',
      radiusSm: 6,
      radiusMd: 12,
      radiusLg: 16,
      radiusPill: 9999,
      space1: 4,
      space2: 8,
      space3: 12,
      space4: 16,
      space6: 24,
      space8: 32,
    };
  }

  return {
    colorMode,
    themeMode,
    ...accentSet,
    bg: '#FBF9F6',
    surface: '#FFFFFF',
    surfaceSubtle: '#F6F3EE',
    surfaceElevated: '#FFFFFF',
    surfaceHover: '#F1EDE7',
    text: '#1B1C1A',
    textSecondary: 'rgba(27, 28, 26, 0.70)',
    textTertiary: 'rgba(27, 28, 26, 0.62)',
    textInverse: '#FFFFFF',
    fill: 'rgba(48, 49, 47, 0.05)',
    line: 'rgba(27, 28, 26, 0.10)',
    lineStrong: 'rgba(27, 28, 26, 0.18)',
    danger: '#C83A2E',
    dangerStrong: '#9E241B',
    dangerSoft: '#FDF0EE',
    warn: '#C56906',
    warnStrong: '#9D5600',
    warnSoft: '#FDF8EA',
    info: '#0C54DB',
    infoSoft: '#EDF5FF',
    radiusSm: 6,
    radiusMd: 12,
    radiusLg: 16,
    radiusPill: 9999,
    space1: 4,
    space2: 8,
    space3: 12,
    space4: 16,
    space6: 24,
    space8: 32,
  };
}
