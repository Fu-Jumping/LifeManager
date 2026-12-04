import type {
  AppSettings,
  ColorModePreference,
  ResolvedColorMode,
  ResolvedThemeMode,
  StartupSnapshot,
  StartupThemeSnapshot,
  ThemeAccentPreference,
} from '../types';

export interface ThemePalette {
  primary: string;
  primaryHover: string;
  itemHover: string;
  windowButton: string;
}

export interface PaperAccentTokenSet {
  accent: string;
  strong: string;
  hover: string;
  soft: string;
  line: string;
  onAccent: string;
}

export const LIGHT_PAPER_BACKGROUND = '#FBF9F6';
export const DARK_PAPER_BACKGROUND = '#161513';
const FIXED_COLOR_SCHEME: ResolvedColorMode = 'light';

export const THEME_PALETTES: Record<ResolvedThemeMode, ThemePalette> = {
  emerald: {
    primary: '#10B981',
    primaryHover: '#34D399',
    itemHover: 'rgba(16, 185, 129, 0.1)',
    windowButton: '#047857',
  },
  sunrise: {
    primary: '#F59E0B',
    primaryHover: '#FBBF24',
    itemHover: 'rgba(245, 158, 11, 0.12)',
    windowButton: '#B45309',
  },
  mist: {
    primary: '#64748B',
    primaryHover: '#475569',
    itemHover: 'rgba(100, 116, 139, 0.12)',
    windowButton: '#475569',
  },
  sky: {
    primary: '#0EA5E9',
    primaryHover: '#0284C7',
    itemHover: 'rgba(14, 165, 233, 0.12)',
    windowButton: '#075985',
  },
  sunset: {
    primary: '#8B5CF6',
    primaryHover: '#A78BFA',
    itemHover: 'rgba(139, 92, 246, 0.12)',
    windowButton: '#6D28D9',
  },
  soil: {
    primary: '#8C5A3C',
    primaryHover: '#6E432A',
    itemHover: 'rgba(140, 90, 60, 0.12)',
    windowButton: '#6E432A',
  },
};

export const PAPER_ACCENT_TOKENS: Record<
  ResolvedColorMode,
  Record<ResolvedThemeMode, PaperAccentTokenSet>
> = {
  light: {
    mist: {
      accent: '#5E6C7D',
      strong: '#465261',
      hover: '#465261',
      soft: 'rgba(94, 108, 125, 0.13)',
      line: 'rgba(94, 108, 125, 0.42)',
      onAccent: '#FFFFFF',
    },
    sunrise: {
      accent: '#D98B16',
      strong: '#B06E0D',
      hover: '#B06E0D',
      soft: 'rgba(217, 139, 22, 0.13)',
      line: 'rgba(217, 139, 22, 0.46)',
      onAccent: '#FFFFFF',
    },
    sky: {
      accent: '#3E96E8',
      strong: '#2374C9',
      hover: '#2D82D6',
      soft: 'rgba(62, 150, 232, 0.11)',
      line: 'rgba(62, 150, 232, 0.38)',
      onAccent: '#FFFFFF',
    },
    emerald: {
      accent: '#2A8851',
      strong: '#1E6B3F',
      hover: '#1E6B3F',
      soft: '#EAF6EE',
      line: '#9FDAB3',
      onAccent: '#FFFFFF',
    },
    sunset: {
      accent: '#7950C9',
      strong: '#5E3AA8',
      hover: '#5E3AA8',
      soft: 'rgba(121, 80, 201, 0.12)',
      line: 'rgba(121, 80, 201, 0.42)',
      onAccent: '#FFFFFF',
    },
    soil: {
      accent: '#8C5A3C',
      strong: '#6E432A',
      hover: '#6E432A',
      soft: 'rgba(140, 90, 60, 0.12)',
      line: 'rgba(140, 90, 60, 0.42)',
      onAccent: '#FFFFFF',
    },
  },
  dark: {
    mist: {
      accent: '#879AB0',
      strong: '#B2C4D8',
      hover: '#96A9BF',
      soft: 'rgba(135, 154, 176, 0.19)',
      line: 'rgba(178, 196, 216, 0.42)',
      onAccent: '#14171A',
    },
    sunrise: {
      accent: '#D98D1A',
      strong: '#F2BF66',
      hover: '#E59C2A',
      soft: 'rgba(217, 141, 26, 0.17)',
      line: 'rgba(242, 191, 102, 0.44)',
      onAccent: '#1A140C',
    },
    sky: {
      accent: '#74B9F7',
      strong: '#9FD0FC',
      hover: '#8AC5F9',
      soft: 'rgba(116, 185, 247, 0.16)',
      line: 'rgba(159, 208, 252, 0.40)',
      onAccent: '#0D1C2E',
    },
    emerald: {
      accent: '#2E8C54',
      strong: '#6FD497',
      hover: '#369D60',
      soft: 'rgba(46, 140, 84, 0.18)',
      line: 'rgba(111, 212, 151, 0.42)',
      onAccent: '#FFFFFF',
    },
    sunset: {
      accent: '#7E54CF',
      strong: '#BFA6F5',
      hover: '#8B63D9',
      soft: 'rgba(126, 84, 207, 0.19)',
      line: 'rgba(191, 166, 245, 0.44)',
      onAccent: '#FFFFFF',
    },
    soil: {
      accent: '#C48760',
      strong: '#E3B391',
      hover: '#D1966F',
      soft: 'rgba(196, 135, 96, 0.18)',
      line: 'rgba(227, 179, 145, 0.44)',
      onAccent: '#1A120D',
    },
  },
};

export interface AppearanceSettingsLike {
  general?: {
    theme?: AppSettings['general']['theme'] | null;
  } | null;
  interface?: {
    colorModePref?: ColorModePreference | null;
    themeAccent?: ResolvedThemeMode | null;
    themeTimeAuto?: boolean | null;
  } | null;
}

export interface ResolvedStartupAppearance extends StartupThemeSnapshot {
  colorMode: ResolvedColorMode;
  colorModePref: ColorModePreference;
  themePref: ThemeAccentPreference;
  themeTimeAuto: boolean;
  themeAccent: ResolvedThemeMode;
}

export const isResolvedThemeMode = (value: unknown): value is ResolvedThemeMode =>
  typeof value === 'string' && value in THEME_PALETTES;

export const isColorModePreference = (value: unknown): value is ColorModePreference =>
  value === 'light' || value === 'dark' || value === 'schedule' || value === 'system';

export const normalizeColorModePreference = (value: unknown): ColorModePreference =>
  isColorModePreference(value) ? value : 'light';

export const normalizeThemeAccent = (
  value: AppSettings['general']['theme'] | null | undefined,
): ResolvedThemeMode => (isResolvedThemeMode(value) ? value : 'emerald');

export const resolveConfiguredTheme = (
  value: AppSettings['general']['theme'] | null | undefined,
  _now = new Date(),
): ResolvedThemeMode => normalizeThemeAccent(value);

export const getScheduleHalfDaySlot = (now = new Date()): 'day' | 'night' => {
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= 7 * 60 && mins < 19 * 60 ? 'day' : 'night';
};

export const resolveColorMode = (
  pref: ColorModePreference,
  now = new Date(),
  systemPrefersDark = false,
): ResolvedColorMode => {
  if (pref === 'light' || pref === 'dark') {
    return pref;
  }

  if (pref === 'schedule') {
    return getScheduleHalfDaySlot(now) === 'night' ? 'dark' : 'light';
  }

  return systemPrefersDark ? 'dark' : 'light';
};

export const resolveThemeAccentByTime = (now = new Date()): ResolvedThemeMode => {
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < 7 * 60) return 'mist';
  if (mins < 11 * 60 + 30) return 'sunrise';
  if (mins < 14 * 60) return 'sky';
  if (mins < 17 * 60 + 30) return 'emerald';
  if (mins < 20 * 60 + 30) return 'sunset';
  return 'soil';
};

export const getStartupBackgroundColor = (colorMode: ResolvedColorMode): string =>
  colorMode === 'dark' ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND;

export const resolveStartupAppearance = (
  settingsLike?: AppearanceSettingsLike | null,
  now = new Date(),
  systemPrefersDark = false,
): ResolvedStartupAppearance => {
  const rawGeneralTheme = settingsLike?.general?.theme;
  const rawInterface = settingsLike?.interface;

  const colorModePref: ColorModePreference = isColorModePreference(rawInterface?.colorModePref)
    ? rawInterface.colorModePref
    : (rawGeneralTheme === 'dark' || rawGeneralTheme === 'light' || rawGeneralTheme === 'system'
      ? rawGeneralTheme
      : 'light');

  const themeTimeAuto = typeof rawInterface?.themeTimeAuto === 'boolean'
    ? rawInterface.themeTimeAuto
    : rawGeneralTheme === 'auto';

  const themeAccent: ResolvedThemeMode = isResolvedThemeMode(rawInterface?.themeAccent)
    ? rawInterface.themeAccent
    : normalizeThemeAccent(rawGeneralTheme);

  const colorMode = resolveColorMode(colorModePref, now, systemPrefersDark);
  const theme = themeTimeAuto ? resolveThemeAccentByTime(now) : themeAccent;
  const backgroundColor = getStartupBackgroundColor(colorMode);

  return {
    userTheme: themeAccent,
    theme,
    backgroundColor,
    colorScheme: colorMode,
    colorMode,
    colorModePref,
    themePref: themeTimeAuto ? 'time' : 'manual',
    themeTimeAuto,
    themeAccent,
  };
};

export const buildStartupThemeSnapshot = (
  value: AppSettings['general']['theme'] | null | undefined,
  now = new Date(),
): StartupThemeSnapshot => {
  const theme = resolveConfiguredTheme(value, now);

  return {
    userTheme: theme,
    theme,
    backgroundColor: LIGHT_PAPER_BACKGROUND,
    colorScheme: FIXED_COLOR_SCHEME,
    colorMode: FIXED_COLOR_SCHEME,
    colorModePref: 'light',
    themePref: 'manual',
  };
};

export const buildStartupSnapshot = (
  value: AppSettings['general']['theme'] | null | undefined,
  showSplashScreen: boolean,
  now = new Date(),
): StartupSnapshot => ({
  ...buildStartupThemeSnapshot(value, now),
  showSplashScreen,
});
