import React, { useEffect, useLayoutEffect, useState } from 'react';
import { ConfigProvider } from 'antd';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import type { AppSettings, StartupThemeSnapshot } from '../types';
import type { ThemeConfig } from 'antd';
import { ThemeContext, type ThemeMode } from './ThemeContext';
import { buildStartupThemeSnapshot } from '../shared/startupTheme';

const FALLBACK_STARTUP_THEME = buildStartupThemeSnapshot('emerald');
const PAPER_BACKGROUND = '#FBF9F6';
const PAPER_TEXT = '#1B1C1A';
const PAPER_ACCENTS = {
  emerald: { primary: '#2A8851', hover: '#237246', soft: 'rgba(42, 136, 81, 0.10)' },
  sunrise: { primary: '#D98B16', hover: '#B8750F', soft: 'rgba(217, 139, 22, 0.12)' },
  sunset: { primary: '#7950C9', hover: '#6741AC', soft: 'rgba(121, 80, 201, 0.11)' },
  mist: { primary: '#5E6C7D', hover: '#4B5869', soft: 'rgba(94, 108, 125, 0.11)' },
  sky: { primary: '#1688BE', hover: '#1073A4', soft: 'rgba(22, 136, 190, 0.11)' },
} as const;
const PAPER_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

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
  documentElement.style.backgroundColor = PAPER_BACKGROUND;
  documentElement.style.colorScheme = snapshot.colorScheme;

  if (body) {
    body.setAttribute('data-theme', snapshot.theme);
    body.style.backgroundColor = PAPER_BACKGROUND;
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
    const accent = PAPER_ACCENTS[resolvedTheme] || PAPER_ACCENTS.emerald;

    return {
      token: {
        colorPrimary: accent.primary,
        colorPrimaryHover: accent.hover,
        colorPrimaryActive: accent.hover,
        colorPrimaryBg: accent.soft,
        colorPrimaryBorder: accent.primary,
        colorPrimaryText: accent.primary,
        colorPrimaryTextHover: accent.hover,
        colorBgLayout: PAPER_BACKGROUND,
        colorBgContainer: '#FFFFFF',
        colorBgElevated: '#FFFFFF',
        colorBgSpotlight: '#F6F3EE',
        colorText: PAPER_TEXT,
        colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
        colorTextTertiary: 'rgba(27, 28, 26, 0.44)',
        colorTextInverse: '#FFFFFF',
        colorBorder: 'rgba(27, 28, 26, 0.10)',
        colorBorderSecondary: 'rgba(27, 28, 26, 0.10)',
        colorFillTertiary: 'rgba(48, 49, 47, 0.05)',
        colorFillSecondary: 'rgba(48, 49, 47, 0.05)',
        colorBgTextHover: 'rgba(48, 49, 47, 0.05)',
        colorBgMask: 'rgba(43, 37, 30, 0.24)',
        colorError: '#B54736',
        colorErrorBg: 'rgba(181, 71, 54, 0.08)',
        colorWarning: '#D98B16',
        borderRadius: 12,
        borderRadiusLG: 16,
        borderRadiusSM: 6,
        borderRadiusXS: 6,
        controlHeight: 32,
        controlHeightLG: 40,
        fontFamily: PAPER_FONT,
        fontSize: 14,
        lineHeight: 1.5,
        boxShadowSecondary: '0 18px 48px rgba(43, 37, 30, 0.14)',
        motionDurationFast: '0.12s',
        motionDurationMid: '0.18s',
        motionDurationSlow: '0.18s',
        motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
      },
      components: {
        Button: {
          borderRadius: 6,
          controlHeight: 32,
          defaultBg: '#FFFFFF',
          defaultBorderColor: 'rgba(27, 28, 26, 0.18)',
          defaultColor: PAPER_TEXT,
          primaryShadow: 'none',
          defaultShadow: 'none',
          dangerShadow: 'none',
        },
        Card: {
          headerBg: 'transparent',
          actionsBg: 'transparent',
          borderRadiusLG: 12,
          boxShadowTertiary: '0 1px 2px rgba(43, 37, 30, 0.04)',
        },
        Layout: {
          siderBg: '#FFFFFF',
          triggerBg: '#FFFFFF',
          bodyBg: PAPER_BACKGROUND,
          headerBg: '#FFFFFF',
        },
        Menu: {
          darkItemBg: PAPER_TEXT,
          darkItemSelectedBg: accent.primary,
          darkItemColor: 'rgba(255, 255, 255, 0.70)',
          darkItemSelectedColor: '#FFFFFF',
          darkItemHoverBg: 'rgba(255, 255, 255, 0.08)',
          itemBg: 'transparent',
          itemHoverBg: accent.soft,
          itemSelectedBg: accent.soft,
          itemSelectedColor: accent.primary,
          activeBarWidth: 0,
        },
        Modal: {
          contentBg: '#FFFFFF',
          headerBg: '#FFFFFF',
          footerBg: '#FFFFFF',
          titleColor: PAPER_TEXT,
          contentColor: PAPER_TEXT,
          borderRadiusLG: 16,
        },
        Drawer: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
        },
        Dropdown: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
          controlItemBgHover: accent.soft,
          controlItemBgActive: accent.soft,
        },
        Select: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
          optionSelectedBg: accent.soft,
          optionActiveBg: accent.soft,
        },
        DatePicker: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
          cellActiveWithRangeBg: accent.soft,
          cellHoverWithRangeBg: accent.soft,
        },
        Popover: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
        },
        Tooltip: {
          colorBgSpotlight: PAPER_TEXT,
          colorTextLightSolid: '#FFFFFF',
          borderRadius: 6,
        },
        Popconfirm: {
          colorBgElevated: '#FFFFFF',
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
          colorBorder: 'rgba(27, 28, 26, 0.10)',
        },
        Input: {
          colorBgContainer: '#FFFFFF',
          colorBorder: 'rgba(27, 28, 26, 0.18)',
          colorText: PAPER_TEXT,
          colorTextPlaceholder: 'rgba(27, 28, 26, 0.44)',
          activeBorderColor: accent.primary,
          hoverBorderColor: accent.primary,
          activeShadow: `0 0 0 2px ${accent.soft}`,
          borderRadius: 6,
        },
        InputNumber: {
          colorBgContainer: '#FFFFFF',
          colorBorder: 'rgba(27, 28, 26, 0.18)',
          colorText: PAPER_TEXT,
          activeBorderColor: accent.primary,
          hoverBorderColor: accent.primary,
          activeShadow: `0 0 0 2px ${accent.soft}`,
          borderRadius: 6,
        },
        Tabs: {
          itemColor: 'rgba(27, 28, 26, 0.70)',
          itemHoverColor: accent.primary,
          itemSelectedColor: accent.primary,
          inkBarColor: accent.primary,
        },
        Tag: {
          defaultBg: 'rgba(48, 49, 47, 0.05)',
          defaultColor: PAPER_TEXT,
          borderRadiusSM: 6,
        },
        Table: {
          headerBg: '#F6F3EE',
          headerColor: PAPER_TEXT,
          colorText: PAPER_TEXT,
          rowHoverBg: '#F6F3EE',
          borderColor: 'rgba(27, 28, 26, 0.10)',
          headerSplitColor: 'rgba(27, 28, 26, 0.10)',
        },
        Form: {
          labelColor: PAPER_TEXT,
          colorText: PAPER_TEXT,
          colorTextSecondary: 'rgba(27, 28, 26, 0.70)',
        },
      },
    };
  }, [resolvedTheme]);

  return (
    <ThemeContext.Provider value={{ currentTheme: resolvedTheme, isDarkMode: false }}>
      <ConfigProvider theme={antdConfig}>
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  );
};
