import React, { createContext, useContext, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import type {
  ColorModePreference,
  ResolvedColorMode,
  ResolvedThemeMode,
} from '@/shared/desktopCore';
import {
  PAPER_THEME_LABELS,
  resolvePaperThemeTokens,
  type PaperThemeTokens,
} from './tokens';

export { PAPER_THEME_LABELS, resolvePaperThemeTokens, type PaperThemeTokens };

export interface PaperThemeContextValue {
  colorMode: ResolvedColorMode;
  colorModePref: ColorModePreference;
  themeMode: ResolvedThemeMode;
  tokens: PaperThemeTokens;
  setColorModePref: (pref: ColorModePreference) => void;
  setThemeMode: (mode: ResolvedThemeMode) => void;
}

const PaperThemeContext = createContext<PaperThemeContextValue | null>(null);

export interface PaperThemeProviderProps {
  initialColorModePref?: ColorModePreference;
  initialThemeMode?: ResolvedThemeMode;
  children: React.ReactNode;
}

export const PaperThemeProvider: React.FC<PaperThemeProviderProps> = ({
  initialColorModePref = 'light',
  initialThemeMode = 'emerald',
  children,
}) => {
  const systemScheme = useColorScheme();
  const [colorModePref, setColorModePref] = useState<ColorModePreference>(initialColorModePref);
  const [themeMode, setThemeMode] = useState<ResolvedThemeMode>(initialThemeMode);

  const colorMode: ResolvedColorMode = useMemo(() => {
    if (colorModePref === 'dark') return 'dark';
    if (colorModePref === 'light') return 'light';
    if (colorModePref === 'system') return systemScheme === 'dark' ? 'dark' : 'light';
    return 'light';
  }, [colorModePref, systemScheme]);

  const tokens = useMemo(
    () => resolvePaperThemeTokens(colorMode, themeMode),
    [colorMode, themeMode],
  );

  const value = useMemo<PaperThemeContextValue>(
    () => ({
      colorMode,
      colorModePref,
      themeMode,
      tokens,
      setColorModePref,
      setThemeMode,
    }),
    [colorMode, colorModePref, themeMode, tokens],
  );

  return React.createElement(PaperThemeContext.Provider, { value }, children);
};

export function usePaperTheme(): PaperThemeContextValue {
  const ctx = useContext(PaperThemeContext);
  if (!ctx) {
    return {
      colorMode: 'light',
      colorModePref: 'light',
      themeMode: 'emerald',
      tokens: resolvePaperThemeTokens('light', 'emerald'),
      setColorModePref: () => {},
      setThemeMode: () => {},
    };
  }
  return ctx;
}
