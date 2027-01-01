import React from 'react';
import dayjs from 'dayjs';
import {
  figmaIcon_close,
  figmaIcon_external_link,
  figmaIcon_lock,
  figmaIcon_pause,
  figmaIcon_play,
  figmaIcon_skip_forward,
} from '../assets/figma-icons/iconEntries';
import { useFocusSessionBridge } from '../pages/focus-timer/useFocusSessionBridge';
import {
  buildFocusTimeDisplay,
  normalizeFocusDisplaySettings,
} from '../pages/focus-timer/focusDisplaySettings';
import {
  buildFocusFloatingResponsiveMetrics,
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  FOCUS_FLOATING_SIZE_LIMITS,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';
import {
  FOCUS_FLOATING_WINDOW_CORNER_RADIUS,
} from './focusFloatingWindowChrome';
import { subscribeFocusCompletionReminder } from '../services/focusCompletionReminder';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import {
  DARK_PAPER_BACKGROUND,
  LIGHT_PAPER_BACKGROUND,
  resolveStartupAppearance,
} from '../shared/startupTheme';
import type {
  AppSettings,
  ColorModePreference,
  FocusDisplaySettings,
  FocusFloatingDisplaySettings,
  ResolvedColorMode,
} from '../types';
import type { TempColorModeOverridePayload } from '../types/electronApi';
import type { FocusLockSnapshot } from '../shared/focusLockTypes';
import './FocusFloatingWindowApp.css';

const RING_SIZE = 86;
const RING_STROKE = 6;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const COMPLETION_NOTICE_DURATION_MS = 2200;

const FOCUS_FLOATING_ICONS = {
  lock: figmaIcon_lock,
  pause: figmaIcon_pause,
  play: figmaIcon_play,
  'skip-forward': figmaIcon_skip_forward,
  close: figmaIcon_close,
  'external-link': figmaIcon_external_link,
} as const;

type FocusFloatingIconName = keyof typeof FOCUS_FLOATING_ICONS;

const FocusFloatingIcon: React.FC<{
  name: FocusFloatingIconName;
  size?: number;
  'aria-hidden'?: boolean;
}> = ({ name, size = 16, 'aria-hidden': ariaHidden = true }) => {
  const entry = FOCUS_FLOATING_ICONS[name];
  return (
    <span
      className="lm-ds-icon"
      data-figma-icon={name}
      aria-hidden={ariaHidden}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox={entry.viewBox}
        width={size}
        height={size}
        fill="none"
        aria-hidden="true"
        focusable="false"
        dangerouslySetInnerHTML={{ __html: entry.inner }}
      />
    </span>
  );
};

const clampProgress = (value: number): number =>
  Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

const getTargetLabel = (selection: ReturnType<typeof useFocusSessionBridge>['snapshot']['selection']) => {
  const label = selection?.label?.trim();
  return label || '选择专注内容';
};

const getPrimaryButtonMeta = (
  snapshot: Pick<
    ReturnType<typeof useFocusSessionBridge>['snapshot'],
    'status' | 'cycle' | 'elapsedMs' | 'timeSeconds' | 'initialTimeSeconds'
  >,
  lockEnforcing: boolean,
) => {
  if (snapshot.status === 'running') {
    if (lockEnforcing) {
      return {
        title: '专注锁定中，点击前往主界面紧急解锁',
        icon: <FocusFloatingIcon name="lock" aria-hidden={true} size={16} />,
        disabled: false,
      };
    }
    return {
      title: '暂停计时',
      icon: <FocusFloatingIcon name="pause" aria-hidden={true} size={16} />,
      disabled: false,
    };
  }

  if (snapshot.status === 'paused') {
    const phase = snapshot.cycle?.phase;
    const isBreakPhase = phase === 'shortBreak' || phase === 'longBreak';
    const isWaitingToStartBreak = isBreakPhase
      && snapshot.elapsedMs <= 0
      && snapshot.timeSeconds >= snapshot.initialTimeSeconds;
    return {
      title: isBreakPhase
        ? (isWaitingToStartBreak ? '开始休息' : '继续休息')
        : '继续专注',
      icon: <FocusFloatingIcon name="play" aria-hidden={true} size={16} />,
      disabled: false,
    };
  }

  return {
    title: '当前没有进行中的专注',
    icon: <FocusFloatingIcon name="play" aria-hidden={true} size={16} />,
    disabled: true,
  };
};

const readSystemPrefersDark = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
};

const readReducedMotion = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

const readInitialTempColorModeOverride = (): TempColorModeOverridePayload => {
  try {
    return window.electronAPI?.getTempColorModeOverride?.() ?? null;
  } catch {
    return null;
  }
};

const readInitialResolvedColorMode = (): ResolvedColorMode => {
  try {
    const snapshot = window.electronAPI?.getStartupThemeSnapshot?.();
    if (snapshot?.colorMode === 'dark' || snapshot?.colorScheme === 'dark') {
      return 'dark';
    }
    if (snapshot?.colorMode === 'light' || snapshot?.colorScheme === 'light') {
      return 'light';
    }
  } catch {
    // 忽略启动快照读取异常。
  }
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (
      root.getAttribute('data-color-mode') === 'dark'
      || root.getAttribute('data-theme') === 'dark'
      || root.classList.contains('lm-focus-floating-dark')
    ) {
      return 'dark';
    }
  }
  return 'light';
};

const applyDomAppearance = (
  settings: AppSettings | null | undefined,
  tempOverride: TempColorModeOverridePayload = null,
): {
  colorModePref: ColorModePreference;
  themeTimeAuto: boolean;
  resolvedColorMode: ResolvedColorMode;
} => {
  const appearance = resolveStartupAppearance(settings, new Date(), readSystemPrefersDark());
  const effectiveColorMode: ResolvedColorMode =
    tempOverride && tempOverride.pref === appearance.colorModePref
      ? tempOverride.colorMode
      : appearance.colorMode;
  const backgroundColor =
    effectiveColorMode === 'dark' ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND;
  const { documentElement, body } = document;

  documentElement.setAttribute('data-theme', appearance.theme);
  documentElement.setAttribute('data-color-mode', effectiveColorMode);
  documentElement.classList.toggle('lm-focus-floating-dark', effectiveColorMode === 'dark');
  documentElement.style.colorScheme = effectiveColorMode;
  documentElement.style.backgroundColor = backgroundColor;

  if (body) {
    body.setAttribute('data-theme', appearance.theme);
    body.setAttribute('data-color-mode', effectiveColorMode);
    body.classList.toggle('lm-focus-floating-dark', effectiveColorMode === 'dark');
    body.style.colorScheme = effectiveColorMode;
    body.style.backgroundColor = backgroundColor;
  }

  return {
    colorModePref: appearance.colorModePref,
    themeTimeAuto: appearance.themeTimeAuto,
    resolvedColorMode: effectiveColorMode,
  };
};

const useOverflowMarquee = (text: string, enabled: boolean) => {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = React.useState(false);

  React.useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) {
      setIsOverflowing(false);
      return undefined;
    }

    const update = () => {
      if (readReducedMotion()) {
        setIsOverflowing(false);
        element.style.removeProperty('--focus-floating-target-width');
        return;
      }

      const computed = window.getComputedStyle(element);
      const horizontalPadding = (
        (Number.parseFloat(computed.paddingLeft || '0') || 0)
        + (Number.parseFloat(computed.paddingRight || '0') || 0)
      );
      const visibleWidth = Math.max(0, element.clientWidth - horizontalPadding);
      element.style.setProperty('--focus-floating-target-width', `${visibleWidth}px`);

      const span = element.firstElementChild as HTMLElement | null;
      const spanStyle = element.classList.contains('is-marquee') && span
        ? window.getComputedStyle(span)
        : null;
      const extraMarqueePadding = spanStyle
        ? (
            (Number.parseFloat(spanStyle.paddingLeft || '0') || 0)
            + (Number.parseFloat(spanStyle.paddingRight || '0') || 0)
          )
        : 0;
      const intrinsicWidth = Math.max(
        span?.scrollWidth ?? 0,
        element.scrollWidth - horizontalPadding,
      ) - extraMarqueePadding;
      setIsOverflowing(intrinsicWidth > visibleWidth + 1);
    };

    update();

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener('resize', update);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      element.style.removeProperty('--focus-floating-target-width');
    };
  }, [enabled, text]);

  return { ref, isOverflowing };
};

const VIEWPORT_DPI_TOLERANCE_PX = 2;

const clampViewportDimension = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max));

const isSupportedFloatingViewportSize = (width: number, height: number): boolean => (
  width >= FOCUS_FLOATING_SIZE_LIMITS.minWidth - VIEWPORT_DPI_TOLERANCE_PX &&
  width <= FOCUS_FLOATING_SIZE_LIMITS.maxWidth + VIEWPORT_DPI_TOLERANCE_PX &&
  height >= FOCUS_FLOATING_SIZE_LIMITS.minHeight - VIEWPORT_DPI_TOLERANCE_PX &&
  height <= FOCUS_FLOATING_SIZE_LIMITS.maxHeight + VIEWPORT_DPI_TOLERANCE_PX
);

const readFloatingViewportSize = (
  fallback: Pick<FocusFloatingDisplaySettings, 'width' | 'height'>,
) => {
  const width = Math.round(window.innerWidth);
  const height = Math.round(window.innerHeight);

  if (Number.isFinite(width) && Number.isFinite(height) && isSupportedFloatingViewportSize(width, height)) {
    return {
      width: clampViewportDimension(
        width,
        FOCUS_FLOATING_SIZE_LIMITS.minWidth,
        FOCUS_FLOATING_SIZE_LIMITS.maxWidth,
      ),
      height: clampViewportDimension(
        height,
        FOCUS_FLOATING_SIZE_LIMITS.minHeight,
        FOCUS_FLOATING_SIZE_LIMITS.maxHeight,
      ),
    };
  }

  return {
    width: fallback.width,
    height: fallback.height,
  };
};

const hasSupportedFloatingViewportSize = (): boolean => (
  isSupportedFloatingViewportSize(
    Math.round(window.innerWidth),
    Math.round(window.innerHeight),
  )
);

const useFocusFloatingViewportSize = (
  fallback: Pick<FocusFloatingDisplaySettings, 'width' | 'height'>,
) => {
  const [viewportSize, setViewportSize] = React.useState(() => readFloatingViewportSize(fallback));

  const fallbackRef = React.useRef(fallback);
  React.useEffect(() => {
    fallbackRef.current = fallback;
  }, [fallback]);

  React.useEffect(() => {
    let frameId: number | null = null;

    const commitViewportSize = () => {
      frameId = null;
      const nextSize = readFloatingViewportSize(fallbackRef.current);
      setViewportSize((previous) => (
        previous.width === nextSize.width && previous.height === nextSize.height
          ? previous
          : nextSize
      ));
    };

    const scheduleViewportSizeUpdate = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      frameId = window.requestAnimationFrame(commitViewportSize);
    };

    scheduleViewportSizeUpdate();
    window.addEventListener('resize', scheduleViewportSizeUpdate);

    return () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener('resize', scheduleViewportSizeUpdate);
    };
  }, [fallback.height, fallback.width]);

  return hasSupportedFloatingViewportSize() ? viewportSize : fallback;
};

const FocusFloatingWindowApp: React.FC = () => {
  const bridge = useFocusSessionBridge();
  const snapshot = bridge.snapshot;
  const [lockSnapshot, setLockSnapshot] = React.useState<FocusLockSnapshot | null>(null);
  const [displaySettings, setDisplaySettings] = React.useState<FocusDisplaySettings>(
    () => normalizeFocusDisplaySettings(null),
  );
  const [floatingDisplaySettings, setFloatingDisplaySettings] =
    React.useState<FocusFloatingDisplaySettings>(
      () => ({ ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS }),
    );
  const [currentTime, setCurrentTime] = React.useState(() => dayjs());
  const [completionNoticeVisible, setCompletionNoticeVisible] = React.useState(false);
  const [dismissedClockJumpGapMs, setDismissedClockJumpGapMs] = React.useState<number | null>(null);
  const [colorModePref, setColorModePref] = React.useState<ColorModePreference>('light');
  const [themeTimeAuto, setThemeTimeAuto] = React.useState(false);
  const [tempColorModeOverride, setTempColorModeOverride] =
    React.useState<TempColorModeOverridePayload>(readInitialTempColorModeOverride);
  const [resolvedColorMode, setResolvedColorMode] =
    React.useState<ResolvedColorMode>(readInitialResolvedColorMode);
  const tempColorModeOverrideRef = React.useRef<TempColorModeOverridePayload>(tempColorModeOverride);
  tempColorModeOverrideRef.current = tempColorModeOverride;
  const latestSettingsRef = React.useRef<AppSettings | null | undefined>(undefined);
  const completionNoticeTimerRef = React.useRef<number | null>(null);
  const targetLabel = getTargetLabel(snapshot.selection);
  const showTargetName = floatingDisplaySettings.showTargetName;
  const { ref: targetRef, isOverflowing } = useOverflowMarquee(targetLabel, showTargetName);
  const progress = clampProgress(snapshot.progressPercent);
  const strokeOffset = RING_CIRCUMFERENCE * (1 - progress / 100);
  const isLockEnforcing = Boolean(lockSnapshot?.enforcing);
  const primary = getPrimaryButtonMeta(snapshot, isLockEnforcing);
  const timeDisplay = React.useMemo(
    () => buildFocusTimeDisplay(snapshot, displaySettings, currentTime),
    [snapshot, displaySettings, currentTime],
  );
  const viewportSize = useFocusFloatingViewportSize(floatingDisplaySettings);
  const responsiveSettings = React.useMemo(
    () => normalizeFocusFloatingDisplaySettings({
      ...floatingDisplaySettings,
      width: viewportSize.width,
      height: viewportSize.height,
    }),
    [floatingDisplaySettings, viewportSize.height, viewportSize.width],
  );
  const responsiveMetrics = React.useMemo(
    () => buildFocusFloatingResponsiveMetrics(responsiveSettings, {
      primaryText: timeDisplay.primaryText,
      timeSize: timeDisplay.timeSize,
      hasSecondaryText: Boolean(timeDisplay.secondaryText),
      showTargetName,
    }),
    [responsiveSettings, showTargetName, timeDisplay.primaryText, timeDisplay.secondaryText, timeDisplay.timeSize],
  );
  const floatingWindowStyle = React.useMemo(() => {
    const chromeBackground =
      resolvedColorMode === 'dark' ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND;
    return {
      '--floating-window-chrome-background': chromeBackground,
      '--floating-native-corner-radius': `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
      '--focus-floating-setting-width': `${responsiveSettings.width}px`,
      '--focus-floating-setting-height': `${responsiveSettings.height}px`,
      '--focus-floating-ring-size': `${responsiveMetrics.ringSize}px`,
      '--focus-floating-time-primary-size': `${responsiveMetrics.primaryFontSize}px`,
      '--focus-floating-time-secondary-size': `${responsiveMetrics.secondaryFontSize}px`,
      '--focus-floating-status-size': `${responsiveMetrics.statusFontSize}px`,
      '--focus-floating-action-size': `${responsiveMetrics.actionSize}px`,
      '--focus-floating-gap': `${responsiveMetrics.gap}px`,
      '--focus-floating-padding-inline': `${responsiveMetrics.paddingInline}px`,
      '--focus-floating-padding-block': `${responsiveMetrics.paddingBlock}px`,
      '--focus-floating-target-height': `${responsiveMetrics.targetHeight}px`,
      '--focus-floating-target-size': `${responsiveMetrics.targetFontSize}px`,
      '--focus-floating-primary-max-width': `${responsiveMetrics.primaryMaxWidth}px`,
    } as React.CSSProperties;
  }, [
    responsiveSettings.height,
    responsiveSettings.width,
    responsiveMetrics.actionSize,
    responsiveMetrics.gap,
    responsiveMetrics.paddingBlock,
    responsiveMetrics.paddingInline,
    responsiveMetrics.primaryFontSize,
    responsiveMetrics.primaryMaxWidth,
    responsiveMetrics.ringSize,
    responsiveMetrics.secondaryFontSize,
    responsiveMetrics.statusFontSize,
    responsiveMetrics.targetFontSize,
    responsiveMetrics.targetHeight,
    resolvedColorMode,
  ]);

  const applySettingsSnapshot = React.useCallback((
    settings: AppSettings | null | undefined,
    override: TempColorModeOverridePayload = tempColorModeOverrideRef.current,
  ) => {
    latestSettingsRef.current = settings;
    setDisplaySettings(normalizeFocusDisplaySettings(settings?.focus?.display));
    const appearanceMeta = applyDomAppearance(settings, override);
    setColorModePref(appearanceMeta.colorModePref);
    setThemeTimeAuto(appearanceMeta.themeTimeAuto);
    setResolvedColorMode(appearanceMeta.resolvedColorMode);
  }, []);

  React.useEffect(() => {
    if (colorModePref !== 'system' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      const appearanceMeta = applyDomAppearance(
        latestSettingsRef.current,
        tempColorModeOverrideRef.current,
      );
      setResolvedColorMode(appearanceMeta.resolvedColorMode);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }

    mediaQuery.addListener?.(handleChange);
    return () => mediaQuery.removeListener?.(handleChange);
  }, [colorModePref]);

  React.useEffect(() => {
    const hadHtmlClass = document.documentElement.classList.contains('focus-floating-window-html');
    const hadBodyClass = document.body.classList.contains('focus-floating-window-body');
    const htmlElement = document.documentElement;
    const bodyElement = document.body;
    const previousHtmlChromeBackground =
      htmlElement.style.getPropertyValue('--floating-window-chrome-background');
    const previousBodyChromeBackground =
      bodyElement.style.getPropertyValue('--floating-window-chrome-background');
    const previousHtmlCornerRadius =
      htmlElement.style.getPropertyValue('--floating-native-corner-radius');
    const previousBodyCornerRadius =
      bodyElement.style.getPropertyValue('--floating-native-corner-radius');

    htmlElement.classList.add('focus-floating-window-html');
    bodyElement.classList.add('focus-floating-window-body');
    htmlElement.style.setProperty(
      '--floating-native-corner-radius',
      `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
    );
    bodyElement.style.setProperty(
      '--floating-native-corner-radius',
      `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
    );

    const restoreProperty = (element: HTMLElement, propertyName: string, value: string) => {
      if (value) {
        element.style.setProperty(propertyName, value);
        return;
      }

      element.style.removeProperty(propertyName);
    };

    return () => {
      if (!hadHtmlClass) {
        htmlElement.classList.remove('focus-floating-window-html');
      }
      if (!hadBodyClass) {
        bodyElement.classList.remove('focus-floating-window-body');
      }
      restoreProperty(
        htmlElement,
        '--floating-window-chrome-background',
        previousHtmlChromeBackground,
      );
      restoreProperty(
        bodyElement,
        '--floating-window-chrome-background',
        previousBodyChromeBackground,
      );
      restoreProperty(htmlElement, '--floating-native-corner-radius', previousHtmlCornerRadius);
      restoreProperty(bodyElement, '--floating-native-corner-radius', previousBodyCornerRadius);
    };
  }, []);

  React.useEffect(() => {
    const chromeBackground =
      resolvedColorMode === 'dark' ? DARK_PAPER_BACKGROUND : LIGHT_PAPER_BACKGROUND;
    document.documentElement.style.setProperty(
      '--floating-window-chrome-background',
      chromeBackground,
    );
    document.body.style.setProperty(
      '--floating-window-chrome-background',
      chromeBackground,
    );
  }, [resolvedColorMode]);

  const currentMinuteKey = currentTime.format('YYYY-MM-DD HH:mm');
  React.useEffect(() => {
    if (colorModePref !== 'schedule' && !themeTimeAuto) {
      return undefined;
    }
    if (latestSettingsRef.current === undefined) {
      return undefined;
    }

    const syncAppearance = () => {
      const appearanceMeta = applyDomAppearance(
        latestSettingsRef.current,
        tempColorModeOverrideRef.current,
      );
      setResolvedColorMode(appearanceMeta.resolvedColorMode);
    };

    syncAppearance();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncAppearance();
      }
    };

    window.addEventListener('focus', syncAppearance);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', syncAppearance);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [colorModePref, themeTimeAuto, currentMinuteKey]);

  React.useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      const delay = 1000 - (Date.now() % 1000);
      timeoutId = setTimeout(() => {
        if (disposed) return;
        setCurrentTime(dayjs());
        tick();
      }, delay);
    };

    tick();

    return () => {
      disposed = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    let receivedLiveSettings = false;

    const initialOverride = readInitialTempColorModeOverride();
    tempColorModeOverrideRef.current = initialOverride;
    setTempColorModeOverride(initialOverride);

    const unsubscribeDb = window.electronAPI?.dbSubscribeUpdated?.((payload) => {
      invalidateRawDbSnapshot();
      if (payload.key === 'settings') {
        receivedLiveSettings = true;
        applySettingsSnapshot(payload.value as AppSettings, tempColorModeOverrideRef.current);
      }
    });

    const unsubscribeTempOverride = window.electronAPI?.subscribeTempColorModeOverride?.(
      (nextOverride) => {
        tempColorModeOverrideRef.current = nextOverride;
        setTempColorModeOverride(nextOverride);
        if (latestSettingsRef.current !== undefined) {
          const appearanceMeta = applyDomAppearance(latestSettingsRef.current, nextOverride);
          setColorModePref(appearanceMeta.colorModePref);
          setThemeTimeAuto(appearanceMeta.themeTimeAuto);
          setResolvedColorMode(appearanceMeta.resolvedColorMode);
        }
      },
    );

    void readSettingsSnapshot()
      .then((settings) => {
        if (!cancelled && !receivedLiveSettings) {
          applySettingsSnapshot(settings, tempColorModeOverrideRef.current);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribeDb?.();
      unsubscribeTempOverride?.();
    };
  }, [applySettingsSnapshot]);

  React.useEffect(() => {
    let cancelled = false;
    let receivedLiveDisplay = false;

    const unsubscribe = window.electronAPI?.focusFloatingSubscribeDisplaySettings?.((settings) => {
      receivedLiveDisplay = true;
      setFloatingDisplaySettings(normalizeFocusFloatingDisplaySettings(settings));
    });

    void window.electronAPI?.focusFloatingGetDisplaySettings?.()
      .then((settings) => {
        if (!cancelled && !receivedLiveDisplay) {
          setFloatingDisplaySettings(normalizeFocusFloatingDisplaySettings(settings));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  React.useEffect(() => {
    const clearCompletionNoticeTimer = () => {
      if (completionNoticeTimerRef.current === null) {
        return;
      }

      window.clearTimeout(completionNoticeTimerRef.current);
      completionNoticeTimerRef.current = null;
    };

    const unsubscribe = subscribeFocusCompletionReminder({
      showToast: () => {
        clearCompletionNoticeTimer();
        setCompletionNoticeVisible(true);
        completionNoticeTimerRef.current = window.setTimeout(() => {
          setCompletionNoticeVisible(false);
          completionNoticeTimerRef.current = null;
        }, COMPLETION_NOTICE_DURATION_MS);
      },
    });

    return () => {
      unsubscribe();
      clearCompletionNoticeTimer();
    };
  }, []);

  React.useEffect(() => {
    if (
      snapshot.status !== 'paused'
      || typeof snapshot.pendingClockJumpGapMs !== 'number'
      || snapshot.pendingClockJumpGapMs <= 0
    ) {
      setDismissedClockJumpGapMs(null);
    }
  }, [snapshot.pendingClockJumpGapMs, snapshot.status]);

  const dismissCompletionNotice = React.useCallback(() => {
    if (completionNoticeTimerRef.current !== null) {
      window.clearTimeout(completionNoticeTimerRef.current);
      completionNoticeTimerRef.current = null;
    }
    setCompletionNoticeVisible(false);
  }, []);

  const showClockJumpNotice = (
    snapshot.status === 'paused'
    && typeof snapshot.pendingClockJumpGapMs === 'number'
    && snapshot.pendingClockJumpGapMs > 0
    && dismissedClockJumpGapMs !== snapshot.pendingClockJumpGapMs
  );

  React.useEffect(() => {
    const api = window.electronAPI;
    let cancelled = false;
    let receivedLive = false;
    let lastSeq = -1;

    const commitLock = (next: FocusLockSnapshot | null | undefined) => {
      if (cancelled || !next) return;
      if (typeof next.seq === 'number') {
        if (next.seq < lastSeq) return;
        lastSeq = next.seq;
      }
      setLockSnapshot(next);
    };

    const unsubscribe = api?.focusLockSubscribe?.((next) => {
      receivedLive = true;
      commitLock(next);
    });

    if (api?.focusLockGetSnapshot) {
      void Promise.resolve(api.focusLockGetSnapshot())
        .then((next) => {
          if (!cancelled && !receivedLive) {
            commitLock(next);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const handlePrimary = () => {
    if (snapshot.status === 'running') {
      if (isLockEnforcing) {
        const revealPromise = window.electronAPI?.focusLockRevealMain?.({ openUnlockModal: true })
          ?? window.electronAPI?.focusFloatingRevealMain?.();
        void Promise.resolve(revealPromise).catch((error) => {
          console.error('Failed to reveal main window for focus lock unlock:', error);
        });
        return;
      }
      void bridge.pause().catch((error) => {
        console.error('Failed to pause focus from floating window:', error);
      });
      return;
    }

    if (snapshot.status === 'paused') {
      void bridge.resume().catch((error) => {
        console.error('Failed to resume focus from floating window:', error);
      });
    }
  };

  return (
    <main
      className="focus-floating-window"
      data-testid="focus-floating-window"
      data-status={snapshot.status}
      data-lock-enforcing={isLockEnforcing ? 'true' : 'false'}
      data-focus-phase={snapshot.cycle?.phase ?? 'none'}
      data-layout-preset={floatingDisplaySettings.layoutPreset}
      data-responsive-layout={responsiveMetrics.responsiveLayout}
      data-density={responsiveMetrics.density}
      data-target-visible={showTargetName ? 'true' : 'false'}
      data-time-size={timeDisplay.timeSize}
      data-clock-mode={timeDisplay.clockMode}
      style={floatingWindowStyle}
      aria-label="专注悬浮窗"
    >
      {completionNoticeVisible ? (
        <div
          className="focus-floating-window__notice"
          role="status"
          aria-live="polite"
          title="本次专注已完成"
        >
          <span className="focus-floating-window__notice-text">本次专注已完成</span>
          <button
            type="button"
            className="focus-floating-window__notice-close"
            aria-label="关闭提示"
            title="关闭提示"
            onClick={dismissCompletionNotice}
          >
            <FocusFloatingIcon name="close" aria-hidden={true} size={10} />
          </button>
        </div>
      ) : showClockJumpNotice ? (
        <div
          className="focus-floating-window__notice"
          data-testid="focus-floating-clock-jump-notice"
          role="status"
          aria-live="polite"
          title="检测到休眠或时间跳变，已自动暂停"
        >
          <span className="focus-floating-window__notice-text">检测到休眠或时间跳变，已自动暂停</span>
          <button
            type="button"
            className="focus-floating-window__notice-close"
            aria-label="关闭提示"
            title="关闭提示"
            onClick={() => setDismissedClockJumpGapMs(snapshot.pendingClockJumpGapMs ?? null)}
          >
            <FocusFloatingIcon name="close" aria-hidden={true} size={10} />
          </button>
        </div>
      ) : null}

      <button
        type="button"
        className="focus-floating-window__icon-button focus-floating-window__close"
        title="隐藏悬浮窗"
        aria-label="隐藏悬浮窗"
        onClick={() => void Promise.resolve(window.electronAPI?.focusFloatingHide?.()).catch((error) => {
          console.error('Failed to hide floating window:', error);
        })}
      >
        <FocusFloatingIcon name="close" aria-hidden={true} size={15} />
      </button>

      <section className="focus-floating-window__ring" aria-label="专注进度">
        <svg
          className="focus-floating-window__ring-svg"
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          role="img"
          aria-label={`专注进度 ${Math.round(progress)}%`}
        >
          <circle
            className="focus-floating-window__ring-track"
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={RING_STROKE}
          />
          <circle
            className="focus-floating-window__ring-value"
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={RING_STROKE}
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={strokeOffset}
          />
        </svg>
        <div className="focus-floating-window__time">
          <strong
            data-time-size={timeDisplay.timeSize}
            style={{ fontFamily: timeDisplay.fontFamily }}
          >
            {timeDisplay.primaryText}
          </strong>
          {timeDisplay.secondaryText ? (
            <span className="focus-floating-window__secondary-time">
              {timeDisplay.secondaryText}
            </span>
          ) : null}
          <span className="focus-floating-window__status">
            {timeDisplay.statusText}
          </span>
        </div>
      </section>

      <div className="focus-floating-window__content">
        {showTargetName ? (
          <div
            ref={targetRef}
            data-testid="focus-floating-target-text"
            className={`focus-floating-window__target${isOverflowing ? ' is-marquee' : ''}`}
            title={targetLabel}
          >
            <span>{targetLabel}</span>
          </div>
        ) : null}

        <div className="focus-floating-window__actions" aria-label="悬浮窗控制">
          <button
            type="button"
            className="focus-floating-window__icon-button"
            title={primary.title}
            aria-label={primary.title}
            disabled={primary.disabled}
            onClick={handlePrimary}
          >
            {primary.icon}
          </button>
          {bridge.snapshot.mode === 'pomodoro'
            && (bridge.snapshot.status === 'running' || bridge.snapshot.status === 'paused')
            && (bridge.snapshot.cycle?.phase === 'shortBreak' || bridge.snapshot.cycle?.phase === 'longBreak') ? (
              <button
                type="button"
                className="focus-floating-window__icon-button"
                data-testid="focus-floating-skip-btn"
                title="跳过休息"
                aria-label="跳过休息"
                onClick={() => void Promise.resolve(bridge.skipBreak()).catch((error) => {
                  console.error('Failed to skip break from floating window:', error);
                })}
              >
                <FocusFloatingIcon name="skip-forward" aria-hidden={true} size={15} />
              </button>
            ) : null}
          <button
            type="button"
            className="focus-floating-window__icon-button"
            title="返回专注时钟"
            aria-label="返回专注时钟"
            onClick={() => void Promise.resolve(window.electronAPI?.focusFloatingRevealMain?.()).catch((error) => {
          console.error('Failed to reveal main window:', error);
        })}
          >
            <FocusFloatingIcon name="external-link" aria-hidden={true} size={16} />
          </button>
        </div>
      </div>
    </main>
  );
};

export default FocusFloatingWindowApp;
