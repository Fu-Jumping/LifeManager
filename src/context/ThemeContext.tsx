import { createContext, useContext } from 'react';
import type {
  AppSettings,
  ColorModePreference,
  ResolvedColorMode,
  ResolvedThemeMode,
} from '../types';

export type ThemeMode = ResolvedThemeMode;

export interface TempColorModeOverride {
  pref: 'schedule' | 'system';
  mode: ResolvedColorMode;
  slot: 'day' | 'night' | null;
}

export interface ToggleColorModeResult {
  mode: ResolvedColorMode;
  message: string;
  isTempOverride: boolean;
  blocked?: boolean;
}

export interface ThemeUpdateOptions {
  persist?: boolean;
}

export interface ThemeContextType {
  currentTheme: ThemeMode;
  resolvedTheme: ThemeMode;
  isDarkMode: boolean;
  userTheme: AppSettings['general']['theme'];
  colorModePref: ColorModePreference;
  resolvedColorMode: ResolvedColorMode;
  themeAccent: ThemeMode;
  themeTimeAuto: boolean;
  tempColorOverride: TempColorModeOverride | null;
  setAppearanceMode: (mode: ColorModePreference, options?: ThemeUpdateOptions) => Promise<void>;
  setThemeAccent: (accent: ThemeMode, options?: ThemeUpdateOptions) => Promise<void>;
  setThemeTimeAuto: (enabled: boolean, options?: ThemeUpdateOptions) => Promise<void>;
  toggleTempColorMode: () => Promise<ToggleColorModeResult>;
}

const noopAsync = async () => undefined;

export const ThemeContext = createContext<ThemeContextType>({
  currentTheme: 'emerald',
  resolvedTheme: 'emerald',
  isDarkMode: false,
  userTheme: 'emerald',
  colorModePref: 'light',
  resolvedColorMode: 'light',
  themeAccent: 'emerald',
  themeTimeAuto: false,
  tempColorOverride: null,
  setAppearanceMode: noopAsync,
  setThemeAccent: noopAsync,
  setThemeTimeAuto: noopAsync,
  toggleTempColorMode: async () => ({
    mode: 'light',
    message: '已切换外观为「浅色纸面」',
    isTempOverride: false,
  }),
});

export const useTheme = () => useContext(ThemeContext);
