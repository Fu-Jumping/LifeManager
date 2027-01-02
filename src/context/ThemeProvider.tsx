import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import type { ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { Locale } from 'antd/es/locale';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import updateLocale from 'dayjs/plugin/updateLocale';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import type {
  AppSettings,
  ColorModePreference,
  ResolvedColorMode,
  StartupThemeSnapshot,
} from '../types';
import type { TempColorModeOverridePayload } from '../types/electronApi';
import {
  ThemeContext,
  type TempColorModeOverride,
  type ThemeMode,
  type ThemeUpdateOptions,
  type ToggleColorModeResult,
} from './ThemeContext';
import {
  DARK_PAPER_BACKGROUND,
  LIGHT_PAPER_BACKGROUND,
  PAPER_ACCENT_TOKENS,
  getScheduleHalfDaySlot,
  getStartupBackgroundColor,
  isColorModePreference,
  isResolvedThemeMode,
  resolveColorMode,
  resolveStartupAppearance,
  resolveThemeAccentByTime,
} from '../shared/startupTheme';
import { formatLogicalDate } from '../utils/logicalDate';
import { mergeSettings } from '../shared/settings';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
} from '../services/externalAgentLeaseState';
import { showGlobalToast } from '../services/globalToast';

dayjs.extend(updateLocale);
dayjs.locale('zh-cn');

// eslint-disable-next-line react-refresh/only-export-components
export const syncDayjsStartOfWeek = (startOfWeek: 0 | 1): 0 | 1 => {
  const normalized: 0 | 1 = startOfWeek === 0 ? 0 : 1;
  dayjs.updateLocale('zh-cn', {
    weekStart: normalized,
  });
  return normalized;
};

const buildAntdLocale = (_startOfWeek: 0 | 1): Locale => ({
  ...zhCN,
  DatePicker: zhCN.DatePicker ? { ...zhCN.DatePicker } : undefined,
  Calendar: zhCN.Calendar
    ? {
        ...zhCN.Calendar,
        ...(zhCN.Calendar.lang ? { lang: { ...zhCN.Calendar.lang } } : {}),
      }
    : undefined,
});

type InternalTempColorModeOverride = TempColorModeOverride & {
  cycleKey?: string;
};

type AppearanceField = 'colorModePref' | 'themeAccent' | 'themeTimeAuto' | 'generalTheme';

const ALL_APPEARANCE_FIELDS: readonly AppearanceField[] = [
  'colorModePref',
  'themeAccent',
  'themeTimeAuto',
  'generalTheme',
];

const getScheduleCycleKey = (now: Date): string => (
  `${formatLogicalDate(now, 7)}:${getScheduleHalfDaySlot(now)}`
);

const toInternalTempOverride = (
  payload: TempColorModeOverridePayload | null | undefined,
  now = new Date(),
): InternalTempColorModeOverride | null => {
  if (!payload) {
    return null;
  }
  if (payload.pref === 'schedule') {
    return {
      pref: 'schedule',
      mode: payload.colorMode,
      slot: getScheduleHalfDaySlot(now),
      cycleKey: getScheduleCycleKey(now),
    };
  }
  return {
    pref: 'system',
    mode: payload.colorMode,
    slot: null,
  };
};

const PAPER_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";
const SYSTEM_DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';
const THEME_TRANSITION_MS = 520;
const CLOCK_POLL_INTERVAL_MS = 60_000;

const readStartupSnapshot = (): StartupThemeSnapshot | null => {
  try {
    return window.electronAPI?.getStartupSnapshot?.()
      ?? window.electronAPI?.getStartupThemeSnapshot?.()
      ?? null;
  } catch {
    return null;
  }
};

const readSystemPrefersDark = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }

  try {
    return window.matchMedia(SYSTEM_DARK_MEDIA_QUERY).matches;
  } catch {
    return false;
  }
};

const applyAppearanceToDom = (
  theme: ThemeMode,
  colorMode: ResolvedColorMode,
) => {
  const backgroundColor = getStartupBackgroundColor(colorMode);
  const { documentElement, body } = document;

  documentElement.setAttribute('data-theme', theme);
  documentElement.setAttribute('data-color-mode', colorMode);
  documentElement.style.backgroundColor = backgroundColor;
  documentElement.style.colorScheme = colorMode;

  if (body) {
    body.setAttribute('data-theme', theme);
    body.setAttribute('data-color-mode', colorMode);
    body.style.backgroundColor = backgroundColor;
    body.style.colorScheme = colorMode;
  }
};

const buildAntdThemeConfig = (
  resolvedTheme: ThemeMode,
  resolvedColorMode: ResolvedColorMode,
): ThemeConfig => {
  const isDark = resolvedColorMode === 'dark';
  const accent = PAPER_ACCENT_TOKENS[resolvedColorMode][resolvedTheme]
    || PAPER_ACCENT_TOKENS[resolvedColorMode].emerald;

  const bgLayout = isDark ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND;
  const bgContainer = isDark ? '#1E1C1A' : '#FFFFFF';
  const bgElevated = isDark ? '#2E2B27' : '#FFFFFF';
  const bgSpotlight = isDark ? '#252320' : '#F6F3EE';
  const textPrimary = isDark ? '#ECEAE6' : '#1B1C1A';
  const textSecondary = isDark ? 'rgba(236, 234, 230, 0.72)' : 'rgba(27, 28, 26, 0.70)';
  const textTertiary = isDark ? 'rgba(236, 234, 230, 0.64)' : 'rgba(27, 28, 26, 0.62)';
  const borderBase = isDark ? 'rgba(244, 240, 234, 0.095)' : 'rgba(27, 28, 26, 0.10)';
  const borderControl = isDark ? 'rgba(244, 240, 234, 0.18)' : 'rgba(27, 28, 26, 0.18)';
  const fillSoft = isDark ? 'rgba(244, 240, 234, 0.085)' : 'rgba(48, 49, 47, 0.05)';
  const bgMask = isDark ? 'rgba(6, 5, 4, 0.64)' : 'rgba(43, 37, 30, 0.24)';
  const errorColor = isDark ? '#F06A60' : '#FD442F';
  const errorBg = isDark ? 'rgba(240, 106, 96, 0.14)' : '#FFF3EF';
  const warningColor = isDark ? '#F0A737' : '#9D5600';
  const warningBg = isDark ? 'rgba(240, 167, 55, 0.15)' : '#FDF8EA';
  const successColor = isDark ? '#8AC36C' : '#70B450';
  const successBg = isDark ? 'rgba(111, 212, 151, 0.15)' : '#F2F8EF';
  const floatShadow = isDark
    ? '0 18px 42px rgba(0, 0, 0, 0.58), 0 2px 8px rgba(0, 0, 0, 0.38)'
    : '0 18px 48px rgba(43, 37, 30, 0.14)';

  return {
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: accent.accent,
      colorPrimaryHover: accent.hover,
      colorPrimaryActive: accent.strong,
      colorPrimaryBg: accent.soft,
      colorPrimaryBorder: accent.line,
      colorPrimaryText: accent.strong,
      colorPrimaryTextHover: accent.hover,
      colorBgLayout: bgLayout,
      colorBgContainer: bgContainer,
      colorBgElevated: bgElevated,
      colorBgSpotlight: bgSpotlight,
      colorText: textPrimary,
      colorTextSecondary: textSecondary,
      colorTextTertiary: textTertiary,
      colorTextLightSolid: accent.onAccent,
      colorBorder: borderBase,
      colorBorderSecondary: borderBase,
      colorFillTertiary: fillSoft,
      colorFillSecondary: fillSoft,
      colorBgTextHover: fillSoft,
      colorBgMask: bgMask,
      colorError: errorColor,
      colorErrorBg: errorBg,
      colorWarning: warningColor,
      colorWarningBg: warningBg,
      colorSuccess: successColor,
      colorSuccessBg: successBg,
      borderRadius: 8,
      borderRadiusLG: 12,
      borderRadiusSM: 6,
      borderRadiusXS: 4,
      controlHeightSM: 24,
      controlHeight: 32,
      controlHeightLG: 40,
      fontFamily: PAPER_FONT,
      fontSize: 14,
      lineHeight: 1.5,
      boxShadowSecondary: floatShadow,
      motionDurationFast: '0.12s',
      motionDurationMid: '0.18s',
      motionDurationSlow: '0.18s',
      motionEaseOut: 'cubic-bezier(0.2, 0, 0, 1)',
    },
    components: {
      Button: {
        borderRadius: 8,
        borderRadiusSM: 6,
        borderRadiusLG: 10,
        controlHeightSM: 24,
        controlHeight: 32,
        controlHeightLG: 40,
        paddingInlineSM: 8,
        paddingInline: 12,
        paddingInlineLG: 14,
        defaultBg: bgContainer,
        defaultBorderColor: borderControl,
        defaultColor: textPrimary,
        primaryColor: accent.onAccent,
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
      },
      Card: {
        headerBg: 'transparent',
        actionsBg: 'transparent',
        borderRadiusLG: 12,
        boxShadowTertiary: isDark
          ? '0 1px 2px rgba(0, 0, 0, 0.36)'
          : '0 1px 2px rgba(43, 37, 30, 0.04)',
      },
      Layout: {
        siderBg: bgLayout,
        triggerBg: bgContainer,
        bodyBg: bgLayout,
        headerBg: bgContainer,
      },
      Menu: {
        darkItemBg: '#1E1C1A',
        darkItemSelectedBg: accent.accent,
        darkItemColor: 'rgba(236, 234, 230, 0.72)',
        darkItemSelectedColor: accent.onAccent,
        darkItemHoverBg: 'rgba(244, 240, 234, 0.08)',
        itemBg: 'transparent',
        itemHoverBg: accent.soft,
        itemSelectedBg: accent.soft,
        itemSelectedColor: accent.strong,
        activeBarWidth: 0,
      },
      Modal: {
        contentBg: bgContainer,
        headerBg: bgContainer,
        footerBg: bgContainer,
        titleColor: textPrimary,
        colorText: textPrimary,
        borderRadiusLG: 16,
      },
      Drawer: {
        colorBgElevated: bgContainer,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderBase,
      },
      Dropdown: {
        colorBgElevated: bgElevated,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderBase,
        controlItemBgHover: accent.soft,
        controlItemBgActive: accent.soft,
      },
      Select: {
        colorBgElevated: bgElevated,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderControl,
        optionSelectedBg: accent.soft,
        optionActiveBg: accent.soft,
        borderRadius: 8,
        borderRadiusSM: 6,
        borderRadiusLG: 10,
        controlHeightSM: 24,
        controlHeight: 32,
        controlHeightLG: 40,
      },
      Switch: {
        trackHeight: 24,
        trackMinWidth: 40,
        handleSize: 18,
        trackPadding: 3,
        colorPrimary: accent.accent,
        colorPrimaryHover: accent.hover,
      },
      Checkbox: {
        borderRadiusSM: 6,
        colorPrimary: accent.accent,
        colorPrimaryHover: accent.hover,
      },
      Avatar: {
        colorTextPlaceholder: fillSoft,
      },
      DatePicker: {
        colorBgElevated: bgElevated,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderBase,
        cellActiveWithRangeBg: accent.soft,
        cellHoverWithRangeBg: accent.soft,
      },
      Popover: {
        colorBgElevated: bgElevated,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderBase,
      },
      Tooltip: {
        colorBgSpotlight: bgElevated,
        colorTextLightSolid: textPrimary,
        borderRadius: 6,
      },
      Popconfirm: {
        colorBgElevated: bgElevated,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
        colorBorder: borderBase,
      },
      Input: {
        colorBgContainer: bgContainer,
        colorBorder: borderControl,
        colorText: textPrimary,
        colorTextPlaceholder: textTertiary,
        activeBorderColor: accent.accent,
        hoverBorderColor: accent.accent,
        activeShadow: `0 0 0 2px ${accent.soft}`,
        borderRadius: 8,
        borderRadiusSM: 6,
        borderRadiusLG: 10,
        controlHeightSM: 24,
        controlHeight: 32,
        controlHeightLG: 40,
      },
      InputNumber: {
        colorBgContainer: bgContainer,
        colorBorder: borderControl,
        colorText: textPrimary,
        activeBorderColor: accent.accent,
        hoverBorderColor: accent.accent,
        activeShadow: `0 0 0 2px ${accent.soft}`,
        borderRadius: 8,
        borderRadiusSM: 6,
        borderRadiusLG: 10,
        controlHeightSM: 24,
        controlHeight: 32,
        controlHeightLG: 40,
      },
      Tabs: {
        itemColor: textSecondary,
        itemHoverColor: accent.strong,
        itemSelectedColor: accent.strong,
        inkBarColor: accent.accent,
      },
      Segmented: {
        trackBg: fillSoft,
        trackPadding: 3,
        borderRadius: 8,
        borderRadiusSM: 6,
        itemSelectedBg: bgContainer,
        itemSelectedColor: textPrimary,
        itemColor: textSecondary,
        itemHoverColor: textPrimary,
        controlHeightSM: 24,
        controlHeight: 32,
        controlHeightLG: 40,
      },
      Tag: {
        defaultBg: fillSoft,
        defaultColor: textPrimary,
        borderRadiusSM: 6,
      },
      Table: {
        headerBg: bgSpotlight,
        headerColor: textPrimary,
        colorText: textPrimary,
        rowHoverBg: bgSpotlight,
        borderColor: borderBase,
        headerSplitColor: borderBase,
      },
      Form: {
        labelColor: textPrimary,
        colorText: textPrimary,
        colorTextSecondary: textSecondary,
      },
    },
  };
};

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [initialSnapshot] = useState(() => readStartupSnapshot());
  const initialColorModePref: ColorModePreference = isColorModePreference(initialSnapshot?.colorModePref)
    ? initialSnapshot.colorModePref
    : (initialSnapshot?.colorMode === 'dark' || initialSnapshot?.colorScheme === 'dark' ? 'dark' : 'light');
  const initialThemeAccent: ThemeMode = isResolvedThemeMode(initialSnapshot?.theme)
    ? initialSnapshot.theme
    : 'emerald';
  const initialThemeTimeAuto = initialSnapshot?.themePref === 'time';

  const [colorModePref, setColorModePref] = useState<ColorModePreference>(initialColorModePref);
  const [themeAccent, setThemeAccentState] = useState<ThemeMode>(initialThemeAccent);
  const [themeTimeAuto, setThemeTimeAutoState] = useState<boolean>(initialThemeTimeAuto);
  const [userTheme, setUserTheme] = useState<AppSettings['general']['theme']>(
    initialSnapshot?.userTheme ?? initialThemeAccent,
  );
  const [initialTempOverride] = useState<InternalTempColorModeOverride | null>(() => {
    try {
      const raw = window.electronAPI?.getTempColorModeOverride?.() ?? null;
      if (!raw || raw.pref !== initialColorModePref) {
        return null;
      }
      return toInternalTempOverride(raw);
    } catch {
      return null;
    }
  });
  const [tempColorOverride, setTempColorOverride] = useState<InternalTempColorModeOverride | null>(initialTempOverride);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => readSystemPrefersDark());
  const [clockTick, setClockTick] = useState<number>(0);

  const transitionTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const appearanceSeqRef = useRef(0);
  const fieldSeqRef = useRef<Record<AppearanceField, number>>({
    colorModePref: 0,
    themeAccent: 0,
    themeTimeAuto: 0,
    generalTheme: 0,
  });
  const fieldCancelSeqRef = useRef<Record<AppearanceField, number>>({
    colorModePref: 0,
    themeAccent: 0,
    themeTimeAuto: 0,
    generalTheme: 0,
  });
  const inFlightAppearanceFieldsRef = useRef<Set<AppearanceField>>(new Set());
  const activePersistPromiseRef = useRef<Promise<void> | null>(null);
  const appearancePersistTimerRef = useRef<number | null>(null);
  const pendingAppearancePatchRef = useRef<Partial<AppSettings['interface']>>({});
  const pendingGeneralThemeRef = useRef<AppSettings['general']['theme'] | undefined>(undefined);
  const lastPersistedSnapshotRef = useRef<{
    colorModePref: ColorModePreference;
    themeAccent: ThemeMode;
    themeTimeAuto: boolean;
    userTheme: AppSettings['general']['theme'];
  }>({
    colorModePref: initialColorModePref,
    themeAccent: initialThemeAccent,
    themeTimeAuto: initialThemeTimeAuto,
    userTheme: initialSnapshot?.userTheme ?? initialThemeAccent,
  });
  const appearancePersistInFlightRef = useRef(false);
  const colorModePrefRef = useRef<ColorModePreference>(colorModePref);
  const resolvedColorModeRef = useRef<ResolvedColorMode>('light');
  const activeTempOverrideRef = useRef<TempColorModeOverride | null>(initialTempOverride);
  const lastSyncedTempOverrideKeyRef = useRef<string>(
    initialTempOverride ? `${initialTempOverride.pref}:${initialTempOverride.mode}` : 'null',
  );
  const systemPrefersDarkRef = useRef<boolean>(systemPrefersDark);
  colorModePrefRef.current = colorModePref;
  systemPrefersDarkRef.current = systemPrefersDark;

  const syncTempOverrideToMain = useCallback((nextOverride: TempColorModeOverride | null) => {
    const payload: TempColorModeOverridePayload = nextOverride
      ? { colorMode: nextOverride.mode, pref: nextOverride.pref }
      : null;
    const nextKey = payload ? `${payload.pref}:${payload.colorMode}` : 'null';
    if (lastSyncedTempOverrideKeyRef.current === nextKey) {
      return;
    }
    lastSyncedTempOverrideKeyRef.current = nextKey;
    window.electronAPI?.syncTempColorModeOverride?.(payload);
  }, []);

  const triggerThemeTransition = useCallback(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.add('is-theme-transitioning');
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = window.setTimeout(() => {
      document.documentElement.classList.remove('is-theme-transitioning');
      transitionTimerRef.current = null;
    }, THEME_TRANSITION_MS);
  }, []);

  const flushAppearancePersistRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    mountedRef.current = true;
    // G1-20: 提前预热 saveSettings 模块，降低应用退出时刷盘超时丢数据的风险。
    void import('../commands/settings').catch(() => undefined);
    const flushOnExit = (): Promise<void> => {
      if (appearancePersistTimerRef.current !== null) {
        window.clearTimeout(appearancePersistTimerRef.current);
        appearancePersistTimerRef.current = null;
      }
      const hasPending =
        Object.keys(pendingAppearancePatchRef.current).length > 0
        || pendingGeneralThemeRef.current !== undefined;
      if (hasPending) {
        return flushAppearancePersistRef.current().catch(() => undefined);
      }
      if (activePersistPromiseRef.current) {
        return activePersistPromiseRef.current.catch(() => undefined);
      }
      return Promise.resolve();
    };
    const handlePageHide = () => {
      void flushOnExit();
    };
    window.addEventListener('pagehide', handlePageHide);
    const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(() => flushOnExit());
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', handlePageHide);
      unsubscribeBeforeQuit?.();
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      void flushOnExit();
      if (typeof document !== 'undefined') {
        document.documentElement.classList.remove('is-theme-transitioning');
      }
    };
  }, []);

  const [startOfWeek, setStartOfWeek] = useState<0 | 1>(1);
  const applySettingsFields = useCallback((
    settings: Partial<AppSettings> | null | undefined,
    excludedFields?: ReadonlySet<AppearanceField>,
  ) => {
    if (!settings) return;
    const appearance = resolveStartupAppearance(settings, new Date(), readSystemPrefersDark());
    const nextStartOfWeek = syncDayjsStartOfWeek(settings.schedule?.startOfWeek === 0 ? 0 : 1);
    setStartOfWeek(nextStartOfWeek);
    let updatedAnyAppearanceField = false;
    if (!excludedFields?.has('colorModePref')) {
      colorModePrefRef.current = appearance.colorModePref;
      setColorModePref(appearance.colorModePref);
      lastPersistedSnapshotRef.current.colorModePref = appearance.colorModePref;
      setTempColorOverride((prev) => {
        if (!prev) return null;
        return prev.pref === appearance.colorModePref ? prev : null;
      });
      updatedAnyAppearanceField = true;
    }
    if (!excludedFields?.has('themeAccent')) {
      setThemeAccentState(appearance.themeAccent);
      lastPersistedSnapshotRef.current.themeAccent = appearance.themeAccent;
      updatedAnyAppearanceField = true;
    }
    if (!excludedFields?.has('themeTimeAuto')) {
      setThemeTimeAutoState(appearance.themeTimeAuto);
      lastPersistedSnapshotRef.current.themeTimeAuto = appearance.themeTimeAuto;
      updatedAnyAppearanceField = true;
    }
    if (!excludedFields?.has('generalTheme')) {
      const nextUserTheme = settings.general?.theme ?? appearance.userTheme;
      setUserTheme(nextUserTheme);
      lastPersistedSnapshotRef.current.userTheme = nextUserTheme;
      updatedAnyAppearanceField = true;
    }
    if (updatedAnyAppearanceField) {
      setClockTick((tick) => tick + 1);
    }
  }, []);

  const syncFromSettings = useCallback((settings: Partial<AppSettings> | null | undefined) => {
    applySettingsFields(settings);
  }, [applySettingsFields]);

  useEffect(() => {
    let cancelled = false;
    let receivedLiveSettingsUpdate = false;
    const startSeq = appearanceSeqRef.current;

    const loadTheme = async () => {
      if (!window.electronAPI?.dbRead) {
        return;
      }

      try {
        const settings = await readSettingsSnapshot();
        // G1-05: 若读取期间已收到实时推送或本地已修改/挂起保存，则跳过初始快照回写。
        if (
          !cancelled
          && !receivedLiveSettingsUpdate
          && appearanceSeqRef.current === startSeq
          && appearancePersistTimerRef.current === null
          && !appearancePersistInFlightRef.current
        ) {
          syncFromSettings(settings);
        }
      } catch {
        // Retain startup snapshot defaults if settings read fails.
      }
    };
    void loadTheme();

    const handleDbUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail as { key?: string; value?: AppSettings } | undefined;
      if (detail?.key !== 'settings') {
        return;
      }
      receivedLiveSettingsUpdate = true;
      const nextSettings = detail.value ?? mergeSettings();
      const busyFields = new Set<AppearanceField>();
      const pendingPatch = pendingAppearancePatchRef.current;
      if (pendingPatch.colorModePref !== undefined) busyFields.add('colorModePref');
      if (pendingPatch.themeAccent !== undefined) busyFields.add('themeAccent');
      if (pendingPatch.themeTimeAuto !== undefined) busyFields.add('themeTimeAuto');
      if (pendingGeneralThemeRef.current !== undefined) busyFields.add('generalTheme');
      inFlightAppearanceFieldsRef.current.forEach((field) => busyFields.add(field));
      if (busyFields.size === 0) {
        syncFromSettings(nextSettings);
      } else {
        // G1-04: 仅保留挂起/在途字段的本地状态，允许非挂起字段同步外部更新。
        applySettingsFields(nextSettings, busyFields);
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);

    // G1-03: 订阅跨窗口临时深浅覆盖同步，避免主窗口与悬浮窗状态漂移。
    const unsubscribeTempOverride = window.electronAPI?.subscribeTempColorModeOverride?.((nextPayload) => {
      if (!nextPayload) {
        lastSyncedTempOverrideKeyRef.current = 'null';
        activeTempOverrideRef.current = null;
        setTempColorOverride(null);
        return;
      }
      if (nextPayload.pref !== colorModePrefRef.current) {
        return;
      }
      lastSyncedTempOverrideKeyRef.current = `${nextPayload.pref}:${nextPayload.colorMode}`;
      const nextOverride = toInternalTempOverride(nextPayload);
      activeTempOverrideRef.current = nextOverride;
      setTempColorOverride(nextOverride);
    });

    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
      unsubscribeTempOverride?.();
    };
  }, [applySettingsFields, syncFromSettings]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia(SYSTEM_DARK_MEDIA_QUERY);
    setSystemPrefersDark(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }

    mediaQuery.addListener?.(handleChange);
    return () => mediaQuery.removeListener?.(handleChange);
  }, []);

  useEffect(() => {
    if (colorModePref !== 'schedule' && !themeTimeAuto) {
      return undefined;
    }

    const syncClockAndScheduleOverride = () => {
      setClockTick((tick) => tick + 1);
      if (tempColorOverride?.pref === 'schedule') {
        const now = new Date();
        const currentSlot = getScheduleHalfDaySlot(now);
        const currentCycleKey = getScheduleCycleKey(now);
        if (
          tempColorOverride.slot !== currentSlot
          || (tempColorOverride.cycleKey !== undefined && tempColorOverride.cycleKey !== currentCycleKey)
        ) {
          triggerThemeTransition();
          activeTempOverrideRef.current = null;
          setTempColorOverride(null);
          syncTempOverrideToMain(null);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncClockAndScheduleOverride();
      }
    };

    const timer = window.setInterval(syncClockAndScheduleOverride, CLOCK_POLL_INTERVAL_MS);
    window.addEventListener('focus', syncClockAndScheduleOverride);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const unsubscribePowerResume = window.electronAPI?.onPowerResume?.(() => {
      syncClockAndScheduleOverride();
    });

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncClockAndScheduleOverride);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribePowerResume?.();
    };
  }, [colorModePref, themeTimeAuto, tempColorOverride, triggerThemeTransition, syncTempOverrideToMain]);

  const nowForRender = useMemo(() => {
    void clockTick;
    return new Date();
  }, [clockTick]);

  const activeTempOverride = useMemo<TempColorModeOverride | null>(() => {
    if (!tempColorOverride || tempColorOverride.pref !== colorModePref) {
      return null;
    }
    if (tempColorOverride.pref === 'schedule') {
      const currentSlot = getScheduleHalfDaySlot(nowForRender);
      const currentCycleKey = getScheduleCycleKey(nowForRender);
      if (
        tempColorOverride.slot !== currentSlot
        || (tempColorOverride.cycleKey !== undefined && tempColorOverride.cycleKey !== currentCycleKey)
      ) {
        return null;
      }
    }
    return tempColorOverride;
  }, [tempColorOverride, colorModePref, nowForRender]);

  const resolvedColorMode: ResolvedColorMode = useMemo(() => {
    if (activeTempOverride) {
      return activeTempOverride.mode;
    }
    return resolveColorMode(colorModePref, nowForRender, systemPrefersDark);
  }, [activeTempOverride, colorModePref, nowForRender, systemPrefersDark]);

  const resolvedTheme: ThemeMode = useMemo(
    () => (themeTimeAuto ? resolveThemeAccentByTime(nowForRender) : themeAccent),
    [themeTimeAuto, themeAccent, nowForRender],
  );
  resolvedColorModeRef.current = resolvedColorMode;
  activeTempOverrideRef.current = activeTempOverride;

  useLayoutEffect(() => {
    applyAppearanceToDom(resolvedTheme, resolvedColorMode);
  }, [resolvedTheme, resolvedColorMode]);

  useEffect(() => {
    syncTempOverrideToMain(activeTempOverride);
  }, [activeTempOverride, syncTempOverrideToMain]);

  const flushAppearancePersist = useCallback(async () => {
    if (appearancePersistInFlightRef.current) {
      return;
    }
    const patch = pendingAppearancePatchRef.current;
    const generalThemePatch = pendingGeneralThemeRef.current;
    if (Object.keys(patch).length === 0 && generalThemePatch === undefined) {
      return;
    }
    const batchFields: AppearanceField[] = [];
    if (patch.colorModePref !== undefined) batchFields.push('colorModePref');
    if (patch.themeAccent !== undefined) batchFields.push('themeAccent');
    if (patch.themeTimeAuto !== undefined) batchFields.push('themeTimeAuto');
    if (generalThemePatch !== undefined) batchFields.push('generalTheme');

    const batchFieldSeqs: Partial<Record<AppearanceField, number>> = {};
    const batchFieldCancelSeqs: Partial<Record<AppearanceField, number>> = {};
    for (const field of batchFields) {
      batchFieldSeqs[field] = fieldSeqRef.current[field];
      batchFieldCancelSeqs[field] = fieldCancelSeqRef.current[field];
      inFlightAppearanceFieldsRef.current.add(field);
    }

    pendingAppearancePatchRef.current = {};
    pendingGeneralThemeRef.current = undefined;
    appearancePersistInFlightRef.current = true;

    const persistTask = (async () => {
      try {
        const { saveSettings } = await import('../commands/settings');
        await saveSettings({
          ...(Object.keys(patch).length > 0 ? { interface: patch } : {}),
          ...(generalThemePatch !== undefined ? { general: { theme: generalThemePatch } } : {}),
        });
        // G1-04: 按字段核对取消序号，仅回写未被后续取消覆盖的成功字段。
        if (
          patch.colorModePref !== undefined
          && fieldCancelSeqRef.current.colorModePref === batchFieldCancelSeqs.colorModePref
        ) {
          lastPersistedSnapshotRef.current.colorModePref = patch.colorModePref;
        }
        if (
          patch.themeAccent !== undefined
          && isResolvedThemeMode(patch.themeAccent)
          && fieldCancelSeqRef.current.themeAccent === batchFieldCancelSeqs.themeAccent
        ) {
          lastPersistedSnapshotRef.current.themeAccent = patch.themeAccent;
        }
        if (
          patch.themeTimeAuto !== undefined
          && fieldCancelSeqRef.current.themeTimeAuto === batchFieldCancelSeqs.themeTimeAuto
        ) {
          lastPersistedSnapshotRef.current.themeTimeAuto = patch.themeTimeAuto;
        }
        if (
          generalThemePatch !== undefined
          && fieldCancelSeqRef.current.generalTheme === batchFieldCancelSeqs.generalTheme
        ) {
          lastPersistedSnapshotRef.current.userTheme = generalThemePatch;
        }
      } catch (error) {
        const rollbackFields = batchFields.filter(
          (field) => fieldSeqRef.current[field] === batchFieldSeqs[field],
        );
        if (mountedRef.current && rollbackFields.length > 0) {
          if (isExternalAgentWriteBlocked()) {
            try {
              const persisted = await readSettingsSnapshot();
              if (mountedRef.current && persisted) {
                const stillUntouched = new Set(
                  rollbackFields.filter(
                    (field) => fieldSeqRef.current[field] === batchFieldSeqs[field],
                  ),
                );
                if (stillUntouched.size > 0) {
                  const excluded = new Set(
                    ALL_APPEARANCE_FIELDS.filter((field) => !stillUntouched.has(field)),
                  );
                  applySettingsFields(persisted, excluded);
                }
              }
            } catch {
              // Ignore snapshot read failures during rollback.
            }
          } else {
            const fallback = lastPersistedSnapshotRef.current;
            for (const field of rollbackFields) {
              if (field === 'colorModePref') {
                colorModePrefRef.current = fallback.colorModePref;
                setColorModePref(fallback.colorModePref);
              } else if (field === 'themeAccent') {
                setThemeAccentState(fallback.themeAccent);
              } else if (field === 'themeTimeAuto') {
                setThemeTimeAutoState(fallback.themeTimeAuto);
              } else if (field === 'generalTheme') {
                setUserTheme(fallback.userTheme);
              }
            }
            showGlobalToast({
              type: 'error',
              content: '外观设置保存失败，已恢复之前的状态',
              duration: 2.5,
              key: 'theme-persist-failed',
            });
          }
        }
        void error;
      } finally {
        for (const field of batchFields) {
          inFlightAppearanceFieldsRef.current.delete(field);
        }
        appearancePersistInFlightRef.current = false;
        activePersistPromiseRef.current = null;
        if (
          mountedRef.current
          && (Object.keys(pendingAppearancePatchRef.current).length > 0 || pendingGeneralThemeRef.current !== undefined)
          && appearancePersistTimerRef.current === null
        ) {
          void flushAppearancePersist();
        }
      }
    })();

    activePersistPromiseRef.current = persistTask;
    await persistTask;
  }, [applySettingsFields]);
  flushAppearancePersistRef.current = flushAppearancePersist;

  const persistInterfaceAppearance = useCallback(
    async (
      patch: Partial<AppSettings['interface']>,
      options?: { generalTheme?: AppSettings['general']['theme'] },
    ) => {
      appearanceSeqRef.current += 1;
      if (patch.colorModePref !== undefined) fieldSeqRef.current.colorModePref += 1;
      if (patch.themeAccent !== undefined) fieldSeqRef.current.themeAccent += 1;
      if (patch.themeTimeAuto !== undefined) fieldSeqRef.current.themeTimeAuto += 1;
      if (options?.generalTheme !== undefined) fieldSeqRef.current.generalTheme += 1;
      pendingAppearancePatchRef.current = {
        ...pendingAppearancePatchRef.current,
        ...patch,
      };
      if (options?.generalTheme !== undefined) {
        pendingGeneralThemeRef.current = options.generalTheme;
      }
      if (appearancePersistTimerRef.current !== null) {
        window.clearTimeout(appearancePersistTimerRef.current);
      }
      appearancePersistTimerRef.current = window.setTimeout(() => {
        appearancePersistTimerRef.current = null;
        void flushAppearancePersist();
      }, 200);
    },
    [flushAppearancePersist],
  );

  const cancelPendingAppearancePersist = useCallback(
    (keys: Array<keyof AppSettings['interface']>, clearGeneralTheme = false) => {
      appearanceSeqRef.current += 1;
      const nextPatch = { ...pendingAppearancePatchRef.current };
      for (const key of keys) {
        delete nextPatch[key];
        if (key === 'colorModePref' || key === 'themeAccent' || key === 'themeTimeAuto') {
          fieldSeqRef.current[key] += 1;
          fieldCancelSeqRef.current[key] += 1;
        }
      }
      pendingAppearancePatchRef.current = nextPatch;
      if (clearGeneralTheme) {
        pendingGeneralThemeRef.current = undefined;
        fieldSeqRef.current.generalTheme += 1;
        fieldCancelSeqRef.current.generalTheme += 1;
      }
      if (
        Object.keys(pendingAppearancePatchRef.current).length === 0
        && pendingGeneralThemeRef.current === undefined
        && appearancePersistTimerRef.current !== null
      ) {
        window.clearTimeout(appearancePersistTimerRef.current);
        appearancePersistTimerRef.current = null;
      }
    },
    [],
  );

  const setAppearanceMode = useCallback(async (
    mode: ColorModePreference,
    options?: ThemeUpdateOptions,
  ) => {
    if (options?.persist !== false && isExternalAgentWriteBlocked()) {
      showGlobalToast({
        type: 'warning',
        content: getExternalAgentWriteBlockedMessage(),
        duration: 2.5,
        key: 'external-agent-write-blocked',
      });
      return;
    }
    triggerThemeTransition();
    setClockTick((tick) => tick + 1);
    colorModePrefRef.current = mode;
    activeTempOverrideRef.current = null;
    resolvedColorModeRef.current = resolveColorMode(mode, new Date(), systemPrefersDarkRef.current);
    setColorModePref(mode);
    setTempColorOverride(null);
    syncTempOverrideToMain(null);
    if (options?.persist === false) {
      cancelPendingAppearancePersist(['colorModePref']);
      return;
    }
    await persistInterfaceAppearance({ colorModePref: mode });
  }, [
    cancelPendingAppearancePersist,
    persistInterfaceAppearance,
    syncTempOverrideToMain,
    triggerThemeTransition,
  ]);

  const setThemeAccent = useCallback(async (
    accent: ThemeMode,
    options?: ThemeUpdateOptions,
  ) => {
    if (options?.persist !== false && isExternalAgentWriteBlocked()) {
      showGlobalToast({
        type: 'warning',
        content: getExternalAgentWriteBlockedMessage(),
        duration: 2.5,
        key: 'external-agent-write-blocked',
      });
      return;
    }
    triggerThemeTransition();
    setThemeAccentState(accent);
    setThemeTimeAutoState(false);
    setUserTheme(accent);
    if (options?.persist === false) {
      cancelPendingAppearancePersist(['themeAccent', 'themeTimeAuto'], true);
      return;
    }
    await persistInterfaceAppearance({ themeAccent: accent, themeTimeAuto: false }, { generalTheme: accent });
  }, [cancelPendingAppearancePersist, persistInterfaceAppearance, triggerThemeTransition]);

  const setThemeTimeAuto = useCallback(async (
    enabled: boolean,
    options?: ThemeUpdateOptions,
  ) => {
    if (options?.persist !== false && isExternalAgentWriteBlocked()) {
      showGlobalToast({
        type: 'warning',
        content: getExternalAgentWriteBlockedMessage(),
        duration: 2.5,
        key: 'external-agent-write-blocked',
      });
      return;
    }
    triggerThemeTransition();
    setClockTick((tick) => tick + 1);
    setThemeTimeAutoState(enabled);
    if (options?.persist === false) {
      cancelPendingAppearancePersist(['themeTimeAuto']);
      return;
    }
    await persistInterfaceAppearance({ themeTimeAuto: enabled });
  }, [cancelPendingAppearancePersist, persistInterfaceAppearance, triggerThemeTransition]);

  const toggleTempColorMode = useCallback(async (): Promise<ToggleColorModeResult> => {
    const now = new Date();
    const currentPref = colorModePrefRef.current;
    const currentOverride = activeTempOverrideRef.current;
    const currentSystemDark = systemPrefersDarkRef.current;
    const nextMode: ResolvedColorMode = resolvedColorModeRef.current === 'dark' ? 'light' : 'dark';
    const nextLabel = nextMode === 'dark' ? '深色暖炭' : '浅色纸面';

    if (currentPref === 'schedule') {
      triggerThemeTransition();
      if (currentOverride?.pref === 'schedule') {
        const restoredMode = resolveColorMode('schedule', now, currentSystemDark);
        const restoredLabel = restoredMode === 'dark' ? '深色暖炭' : '浅色纸面';
        activeTempOverrideRef.current = null;
        resolvedColorModeRef.current = restoredMode;
        setTempColorOverride(null);
        syncTempOverrideToMain(null);
        return {
          mode: restoredMode,
          message: `已恢复昼夜自动（当前为「${restoredLabel}」）`,
          isTempOverride: false,
        };
      }

      const slot = getScheduleHalfDaySlot(now);
      const cycleKey = getScheduleCycleKey(now);
      const nextBoundary = slot === 'day' ? '今晚 19:00' : (now.getHours() < 7 ? '今早 07:00' : '明早 07:00');
      const nextOverride: InternalTempColorModeOverride = { pref: 'schedule', mode: nextMode, slot, cycleKey };
      activeTempOverrideRef.current = nextOverride;
      resolvedColorModeRef.current = nextMode;
      setTempColorOverride(nextOverride);
      syncTempOverrideToMain(nextOverride);
      return {
        mode: nextMode,
        message: `已临时切为「${nextLabel}」，将在${nextBoundary}恢复昼夜自动`,
        isTempOverride: true,
      };
    }

    if (currentPref === 'system') {
      triggerThemeTransition();
      if (currentOverride?.pref === 'system') {
        const restoredMode = resolveColorMode('system', now, currentSystemDark);
        const restoredLabel = restoredMode === 'dark' ? '深色暖炭' : '浅色纸面';
        activeTempOverrideRef.current = null;
        resolvedColorModeRef.current = restoredMode;
        setTempColorOverride(null);
        syncTempOverrideToMain(null);
        return {
          mode: restoredMode,
          message: `已恢复跟随系统（当前为「${restoredLabel}」）`,
          isTempOverride: false,
        };
      }

      const nextOverride: InternalTempColorModeOverride = { pref: 'system', mode: nextMode, slot: null };
      activeTempOverrideRef.current = nextOverride;
      resolvedColorModeRef.current = nextMode;
      setTempColorOverride(nextOverride);
      syncTempOverrideToMain(nextOverride);
      return {
        mode: nextMode,
        message: `已临时切为「${nextLabel}」（再点一次恢复跟随系统）`,
        isTempOverride: true,
      };
    }

    if (isExternalAgentWriteBlocked()) {
      const blockedMsg = getExternalAgentWriteBlockedMessage();
      showGlobalToast({
        type: 'warning',
        content: blockedMsg,
        duration: 2.5,
        key: 'external-agent-write-blocked',
      });
      return {
        mode: resolvedColorModeRef.current,
        message: blockedMsg,
        isTempOverride: Boolean(currentOverride),
        blocked: true,
      };
    }

    await setAppearanceMode(nextMode);
    return {
      mode: nextMode,
      message: `已切换外观为「${nextLabel}」`,
      isTempOverride: false,
    };
  }, [setAppearanceMode, syncTempOverrideToMain, triggerThemeTransition]);

  const isDarkMode = resolvedColorMode === 'dark';

  const antdConfig = useMemo(
    () => buildAntdThemeConfig(resolvedTheme, resolvedColorMode),
    [resolvedTheme, resolvedColorMode],
  );

  const contextValue = useMemo(
    () => ({
      currentTheme: resolvedTheme,
      resolvedTheme,
      isDarkMode,
      userTheme,
      colorModePref,
      resolvedColorMode,
      themeAccent,
      themeTimeAuto,
      tempColorOverride: activeTempOverride,
      setAppearanceMode,
      setThemeAccent,
      setThemeTimeAuto,
      toggleTempColorMode,
    }),
    [
      resolvedTheme,
      isDarkMode,
      userTheme,
      colorModePref,
      resolvedColorMode,
      themeAccent,
      themeTimeAuto,
      activeTempOverride,
      setAppearanceMode,
      setThemeAccent,
      setThemeTimeAuto,
      toggleTempColorMode,
    ],
  );

  const antdLocale = useMemo(
    () => buildAntdLocale(startOfWeek),
    [startOfWeek],
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      <ConfigProvider theme={antdConfig} locale={antdLocale}>
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  );
};
