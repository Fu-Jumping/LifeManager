import React, { createContext, useContext } from 'react';

export type ThemeMode = 'emerald' | 'soil' | 'sunrise' | 'sunset' | 'mist' | 'sky' | 'auto';

interface ThemeContextType {
  currentTheme: ThemeMode;
  isDarkMode: boolean;
}

export const ThemeContext = createContext<ThemeContextType>({
  currentTheme: 'emerald',
  isDarkMode: false,
});

export const useTheme = () => useContext(ThemeContext);
