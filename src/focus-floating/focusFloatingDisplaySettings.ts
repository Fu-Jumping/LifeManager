import type {
  FocusFloatingDisplaySettings,
  FocusFloatingLayoutPreset,
  FocusFloatingResponsiveLayout,
  FocusTimeSize,
} from '../types';

export const FOCUS_FLOATING_LAYOUT_SIZES: Record<
  FocusFloatingLayoutPreset,
  { width: number; height: number }
> = {
  compact: { width: 220, height: 96 },
  standard: { width: 260, height: 128 },
  bar: { width: 320, height: 72 },
};

export const FOCUS_FLOATING_SIZE_LIMITS = {
  minWidth: 220,
  maxWidth: 420,
  minHeight: 72,
  maxHeight: 220,
} as const;

export const DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS: FocusFloatingDisplaySettings = {
  layoutPreset: 'standard',
  showTargetName: true,
  width: FOCUS_FLOATING_LAYOUT_SIZES.standard.width,
  height: FOCUS_FLOATING_LAYOUT_SIZES.standard.height,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, max));

export type FocusFloatingDensity = 'compact' | 'normal' | 'comfortable';

export interface FocusFloatingResponsiveMetrics {
  responsiveLayout: FocusFloatingResponsiveLayout;
  density: FocusFloatingDensity;
  ringSize: number;
  primaryFontSize: number;
  secondaryFontSize: number;
  statusFontSize: number;
  actionSize: number;
  gap: number;
  primaryMaxWidth: number;
}

export interface FocusFloatingResponsiveMetricOptions {
  primaryText: string;
  timeSize: FocusTimeSize;
  hasSecondaryText: boolean;
  showTargetName: boolean;
}

export const normalizeFocusFloatingLayoutPreset = (
  value: unknown,
): FocusFloatingLayoutPreset =>
  value === 'compact' || value === 'standard' || value === 'bar'
    ? value
    : DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.layoutPreset;

export const getFocusFloatingLayoutSize = (
  layoutPreset: FocusFloatingLayoutPreset,
) => FOCUS_FLOATING_LAYOUT_SIZES[normalizeFocusFloatingLayoutPreset(layoutPreset)];

export const normalizeFocusFloatingWidth = (
  value: unknown,
  fallback = DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.width,
): number =>
  Math.round(clamp(
    isFiniteNumber(value) ? value : fallback,
    FOCUS_FLOATING_SIZE_LIMITS.minWidth,
    FOCUS_FLOATING_SIZE_LIMITS.maxWidth,
  ));

export const normalizeFocusFloatingHeight = (
  value: unknown,
  fallback = DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.height,
): number =>
  Math.round(clamp(
    isFiniteNumber(value) ? value : fallback,
    FOCUS_FLOATING_SIZE_LIMITS.minHeight,
    FOCUS_FLOATING_SIZE_LIMITS.maxHeight,
  ));

export const normalizeFocusFloatingDisplaySettings = (
  value: unknown,
): FocusFloatingDisplaySettings => {
  if (!isRecord(value)) {
    return { ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS };
  }

  const layoutPreset = normalizeFocusFloatingLayoutPreset(value.layoutPreset);
  const presetSize = getFocusFloatingLayoutSize(layoutPreset);

  return {
    layoutPreset,
    showTargetName: typeof value.showTargetName === 'boolean'
      ? value.showTargetName
      : DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.showTargetName,
    width: normalizeFocusFloatingWidth(value.width, presetSize.width),
    height: normalizeFocusFloatingHeight(value.height, presetSize.height),
  };
};

export const mergeFocusFloatingDisplaySettings = (
  current: FocusFloatingDisplaySettings,
  patch: Partial<FocusFloatingDisplaySettings>,
): FocusFloatingDisplaySettings => {
  const normalizedCurrent = normalizeFocusFloatingDisplaySettings(current);
  const nextLayoutPreset = normalizeFocusFloatingLayoutPreset(
    patch.layoutPreset ?? normalizedCurrent.layoutPreset,
  );
  const presetSize = getFocusFloatingLayoutSize(nextLayoutPreset);
  const resetSizeForPreset = patch.layoutPreset !== undefined;

  return normalizeFocusFloatingDisplaySettings({
    layoutPreset: nextLayoutPreset,
    showTargetName: patch.showTargetName ?? normalizedCurrent.showTargetName,
    width: patch.width ?? (resetSizeForPreset ? presetSize.width : normalizedCurrent.width),
    height: patch.height ?? (resetSizeForPreset ? presetSize.height : normalizedCurrent.height),
  });
};

export const getFocusFloatingWindowSize = (
  settings: FocusFloatingDisplaySettings,
) => {
  const normalizedSettings = normalizeFocusFloatingDisplaySettings(settings);
  return {
    width: normalizedSettings.width,
    height: normalizedSettings.height,
  };
};

export const getFocusFloatingResponsiveLayout = (
  settings: FocusFloatingDisplaySettings,
): FocusFloatingResponsiveLayout => {
  const { width, height } = getFocusFloatingWindowSize(settings);
  const aspectRatio = width / Math.max(1, height);

  if (height <= 96 || (height <= 128 && (aspectRatio >= 3.2 || width >= 320))) {
    return 'bar';
  }

  if (width <= 250 && height >= 136) {
    return 'stack';
  }

  return 'standard';
};

const getDensity = (
  layout: FocusFloatingResponsiveLayout,
  height: number,
): FocusFloatingDensity => {
  if (layout === 'bar' || height <= 104) {
    return 'compact';
  }

  if (layout === 'stack' || height >= 156) {
    return 'comfortable';
  }

  return 'normal';
};

const getBasePrimaryFontSize = (
  layout: FocusFloatingResponsiveLayout,
  timeSize: FocusTimeSize,
): number => {
  const base = {
    compact: 18,
    normal: 21,
    large: 24,
  }[timeSize];

  if (layout === 'bar') {
    return {
      compact: 18,
      normal: 20,
      large: 22,
    }[timeSize];
  }

  if (layout === 'stack') {
    return base - 1;
  }

  return base;
};

const getRingSize = (
  layout: FocusFloatingResponsiveLayout,
  width: number,
  height: number,
  hasSecondaryText: boolean,
): number => {
  if (layout === 'bar') {
    if (height <= 80) {
      return 56;
    }

    return Math.round(clamp(height - (hasSecondaryText ? 34 : 28), 58, 74));
  }

  if (layout === 'stack') {
    return Math.round(clamp(Math.min(width - 48, height - 76), 70, 92));
  }

  return Math.round(clamp(Math.min(86, height - 42), 66, 86));
};

export const buildFocusFloatingResponsiveMetrics = (
  settings: FocusFloatingDisplaySettings,
  options: FocusFloatingResponsiveMetricOptions,
): FocusFloatingResponsiveMetrics => {
  const { width, height } = getFocusFloatingWindowSize(settings);
  const responsiveLayout = getFocusFloatingResponsiveLayout(settings);
  const density = getDensity(responsiveLayout, height);
  const ringSize = getRingSize(
    responsiveLayout,
    width,
    height,
    options.hasSecondaryText,
  );
  const basePrimaryFontSize = getBasePrimaryFontSize(responsiveLayout, options.timeSize);
  const estimatedCharacterCount = Math.max(1, options.primaryText.trim().length);
  const maxReadableTimeWidth = responsiveLayout === 'bar'
    ? 78
    : responsiveLayout === 'stack'
      ? Math.min(width - 28, Math.max(88, ringSize + 2))
      : Math.min(width - ringSize - 34, Math.max(74, ringSize - 8));
  const primaryMaxWidth = Math.max(
    40,
    Math.round(Math.min(width - 16, Math.max(ringSize - 12, maxReadableTimeWidth))),
  );
  const fittedFontSize = primaryMaxWidth / (estimatedCharacterCount * 0.58);
  const primaryFontSize = Math.round(clamp(
    Math.min(basePrimaryFontSize, fittedFontSize),
    12,
    basePrimaryFontSize,
  ));

  return {
    responsiveLayout,
    density,
    ringSize,
    primaryFontSize,
    secondaryFontSize: responsiveLayout === 'bar' ? 10 : density === 'comfortable' ? 11 : 10,
    statusFontSize: responsiveLayout === 'bar' ? 10 : density === 'comfortable' ? 11 : 10,
    actionSize: responsiveLayout === 'standard' ? 28 : 26,
    gap: responsiveLayout === 'bar' ? 6 : 8,
    primaryMaxWidth,
  };
};
