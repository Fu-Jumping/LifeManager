import React, { createContext, useContext } from 'react';
import type { ResolvedThemeMode } from '../types';

export type ThemeMode = ResolvedThemeMode;

interface ThemeContextType {
  currentTheme: ThemeMode;
  isDarkMode: boolean;
}

export const ThemeContext = createContext<ThemeContextType>({
  currentTheme: 'emerald',
  isDarkMode: false,
});

export const useTheme = () => useContext(ThemeContext);
