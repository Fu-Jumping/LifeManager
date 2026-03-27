import React, { useEffect, useState } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import type { AppSettings } from '../types';
import type { ThemeConfig } from 'antd';
import { ThemeContext, type ThemeMode } from './ThemeContext';

const THEME_PRESETS: Record<string, {
  primary: string;
  bgLayout: string;
  bgSider: string;
  bgContainer: string;
  algorithm: any;
}> = {
  emerald: {
    primary: '#10B981',
    bgLayout: '#F0FDF4',
    bgSider: '#064E3B',
    bgContainer: '#FFFFFF',
    algorithm: antdTheme.defaultAlgorithm,
  },
  soil: {
    primary: '#34D399',
    bgLayout: '#111827',
    bgSider: '#000000',
    bgContainer: '#1F2937',
    algorithm: antdTheme.darkAlgorithm,
  },
  sunrise: {
    primary: '#F59E0B',
    bgLayout: '#FFFBEB',
    bgSider: '#78350F',
    bgContainer: '#FFFFFF',
    algorithm: antdTheme.defaultAlgorithm,
  },
  sunset: {
    primary: '#8B5CF6',
    bgLayout: '#F5F3FF',
    bgSider: '#4C1D95',
    bgContainer: '#FFFFFF',
    algorithm: antdTheme.defaultAlgorithm,
  },
  mist: {
    primary: '#64748b',
    bgLayout: '#f8fafc',
    bgSider: '#475569',
    bgContainer: '#ffffff',
    algorithm: antdTheme.defaultAlgorithm,
  },
  sky: {
    primary: '#0EA5E9',
    bgLayout: '#F0F9FF',
    bgSider: '#0C4A6E',
    bgContainer: '#FFFFFF',
    algorithm: antdTheme.defaultAlgorithm,
  },
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [userTheme, setUserTheme] = useState<ThemeMode | 'light' | 'dark' | 'system'>('emerald');
  const [resolvedTheme, setResolvedTheme] = useState<ThemeMode>('emerald');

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

  useEffect(() => {
    const calculateTheme = () => {
      if (userTheme === 'auto' || userTheme === 'system') {
        const hour = new Date().getHours();
        if (hour >= 5 && hour < 8) return 'mist';
        if (hour >= 8 && hour < 11) return 'sunrise';
        if (hour >= 11 && hour < 14) return 'emerald';
        if (hour >= 14 && hour < 16) return 'sky';
        if (hour >= 16 && hour < 19) return 'sunset';
        return 'soil';
      }

      if (userTheme === 'light') return 'emerald';
      if (userTheme === 'dark') return 'soil';

      return userTheme as ThemeMode;
    };

    const update = () => {
      const next = calculateTheme();
      setResolvedTheme(next);
      document.body.setAttribute('data-theme', next);
    };

    update();
    const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [userTheme]);

  const antdConfig: ThemeConfig = React.useMemo(() => {
    const preset = THEME_PRESETS[resolvedTheme] || THEME_PRESETS.emerald;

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
      algorithm: preset.algorithm,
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
