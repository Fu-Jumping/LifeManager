import type { AppSettings, ResolvedThemeMode, StartupThemeSnapshot } from '../types';

export interface ThemePalette {
  primary: string;
  bgLayout: string;
  bgSider: string;
  bgContainer: string;
  colorScheme: 'light' | 'dark';
}

export const THEME_PALETTES: Record<ResolvedThemeMode, ThemePalette> = {
  emerald: {
    primary: '#10B981',
    bgLayout: '#F0FDF4',
    bgSider: '#064E3B',
    bgContainer: '#FFFFFF',
    colorScheme: 'light',
  },
  soil: {
    primary: '#34D399',
    bgLayout: '#111827',
    bgSider: '#000000',
    bgContainer: '#1F2937',
    colorScheme: 'dark',
  },
  sunrise: {
    primary: '#F59E0B',
    bgLayout: '#FFFBEB',
    bgSider: '#78350F',
    bgContainer: '#FFFFFF',
    colorScheme: 'light',
  },
  sunset: {
    primary: '#8B5CF6',
    bgLayout: '#F5F3FF',
    bgSider: '#4C1D95',
    bgContainer: '#FFFFFF',
    colorScheme: 'light',
  },
  mist: {
    primary: '#64748B',
    bgLayout: '#F8FAFC',
    bgSider: '#475569',
    bgContainer: '#FFFFFF',
    colorScheme: 'light',
  },
  sky: {
    primary: '#0EA5E9',
    bgLayout: '#F0F9FF',
    bgSider: '#0C4A6E',
    bgContainer: '#FFFFFF',
    colorScheme: 'light',
  },
};

const isResolvedThemeMode = (value: unknown): value is ResolvedThemeMode =>
  typeof value === 'string' && value in THEME_PALETTES;

const normalizeUserTheme = (
  value: AppSettings['general']['theme'] | null | undefined,
): AppSettings['general']['theme'] =>
  value === 'auto'
  || value === 'system'
  || value === 'light'
  || value === 'dark'
  || isResolvedThemeMode(value)
    ? value
    : 'emerald';

export const resolveConfiguredTheme = (
  value: AppSettings['general']['theme'] | null | undefined,
  now = new Date(),
): ResolvedThemeMode => {
  const userTheme = normalizeUserTheme(value);

  if (userTheme === 'auto' || userTheme === 'system') {
    const hour = now.getHours();
    if (hour >= 5 && hour < 8) return 'mist';
    if (hour >= 8 && hour < 11) return 'sunrise';
    if (hour >= 11 && hour < 14) return 'emerald';
    if (hour >= 14 && hour < 16) return 'sky';
    if (hour >= 16 && hour < 19) return 'sunset';
    return 'soil';
  }

  if (userTheme === 'light') return 'emerald';
  if (userTheme === 'dark') return 'soil';
  return userTheme;
};

export const buildStartupThemeSnapshot = (
  value: AppSettings['general']['theme'] | null | undefined,
  now = new Date(),
): StartupThemeSnapshot => {
  const userTheme = normalizeUserTheme(value);
  const theme = resolveConfiguredTheme(userTheme, now);
  const palette = THEME_PALETTES[theme];

  return {
    userTheme,
    theme,
    backgroundColor: palette.bgLayout,
    colorScheme: palette.colorScheme,
  };
};
