import type { AppSettings, ResolvedThemeMode, StartupSnapshot, StartupThemeSnapshot } from '../types';

export interface ThemePalette {
  primary: string;
  primaryHover: string;
  itemHover: string;
  windowButton: string;
}

const FIXED_LIGHT_BACKGROUND = '#FBF9F6';
const FIXED_COLOR_SCHEME = 'light' as const;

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
};

const isResolvedThemeMode = (value: unknown): value is ResolvedThemeMode =>
  typeof value === 'string' && value in THEME_PALETTES;

export const normalizeThemeAccent = (
  value: AppSettings['general']['theme'] | null | undefined,
): ResolvedThemeMode => (isResolvedThemeMode(value) ? value : 'emerald');

export const resolveConfiguredTheme = (
  value: AppSettings['general']['theme'] | null | undefined,
  _now = new Date(),
): ResolvedThemeMode => normalizeThemeAccent(value);

export const buildStartupThemeSnapshot = (
  value: AppSettings['general']['theme'] | null | undefined,
  now = new Date(),
): StartupThemeSnapshot => {
  const theme = resolveConfiguredTheme(value, now);

  return {
    userTheme: theme,
    theme,
    backgroundColor: FIXED_LIGHT_BACKGROUND,
    colorScheme: FIXED_COLOR_SCHEME,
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
