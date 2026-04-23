import React, { useEffect, useLayoutEffect, useState } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import type { AppSettings, StartupThemeSnapshot } from '../types';
import type { ThemeConfig } from 'antd';
import { ThemeContext, type ThemeMode } from './ThemeContext';
import { buildStartupThemeSnapshot, THEME_PALETTES } from '../shared/startupTheme';

const FALLBACK_STARTUP_THEME = buildStartupThemeSnapshot('emerald');

const readStartupThemeSnapshot = (): StartupThemeSnapshot | null => {
  try {
    return window.electronAPI?.getStartupThemeSnapshot?.() ?? null;
  } catch {
    return null;
  }
};

const applyStartupThemeSnapshot = (snapshot: StartupThemeSnapshot) => {
  const { documentElement, body } = document;
  documentElement.setAttribute('data-theme', snapshot.theme);
  documentElement.style.backgroundColor = snapshot.backgroundColor;
  documentElement.style.colorScheme = snapshot.colorScheme;

  if (body) {
    body.setAttribute('data-theme', snapshot.theme);
    body.style.backgroundColor = snapshot.backgroundColor;
    body.style.colorScheme = snapshot.colorScheme;
  }
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const startupThemeSnapshot = readStartupThemeSnapshot() ?? FALLBACK_STARTUP_THEME;
  const [userTheme, setUserTheme] = useState<AppSettings['general']['theme']>(
    startupThemeSnapshot.userTheme,
  );
  const [resolvedTheme, setResolvedTheme] = useState<ThemeMode>(startupThemeSnapshot.theme);

  useEffect(() => {
    const loadTheme = async () => {
      const settings = await readSettingsSnapshot();
      if (settings.general?.theme) {
        setUserTheme(settings.general.theme);
      }
    };
    loadTheme();

    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.key === 'settings') {
        const settings = detail.value as AppSettings;
        if (settings.general?.theme) {
          setUserTheme(settings.general.theme);
        }
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, []);

  useLayoutEffect(() => {
    const update = () => {
      const nextSnapshot = buildStartupThemeSnapshot(userTheme);
      setResolvedTheme(nextSnapshot.theme);
      applyStartupThemeSnapshot(nextSnapshot);
    };

    update();

    if (userTheme !== 'auto' && userTheme !== 'system') {
      return undefined;
    }

    const timer = window.setInterval(update, 60000);
    return () => window.clearInterval(timer);
  }, [userTheme]);

  const antdConfig: ThemeConfig = React.useMemo(() => {
    const preset = THEME_PALETTES[resolvedTheme] || THEME_PALETTES.emerald;

    return {
      token: {
        colorPrimary: preset.primary,
        colorBgLayout: preset.bgLayout,
        colorBgContainer: preset.bgContainer,
        borderRadius: 12,
        fontFamily: "'Nunito', 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
      },
      components: {
        Button: {
          borderRadius: 999,
        },
        Card: {
          headerBg: 'transparent',
          actionsBg: 'transparent',
        },
        Layout: {
          siderBg: preset.bgSider,
          triggerBg: preset.bgSider,
          bodyBg: preset.bgLayout,
          headerBg: preset.bgLayout,
        },
        Menu: {
          darkItemBg: preset.bgSider,
          darkItemSelectedBg: preset.primary,
          darkItemColor: 'rgba(255, 255, 255, 0.7)',
          darkItemSelectedColor: '#ffffff',
          itemBg: 'transparent',
        },
      },
      algorithm:
        preset.colorScheme === 'dark'
          ? antdTheme.darkAlgorithm
          : antdTheme.defaultAlgorithm,
    };
  }, [resolvedTheme]);

  return (
    <ThemeContext.Provider value={{ currentTheme: resolvedTheme, isDarkMode: resolvedTheme === 'soil' }}>
      <ConfigProvider theme={antdConfig}>
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  );
};
