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

const roundedLerp = (min: number, max: number, amount: number): number =>
  Math.round(min + (max - min) * amount);

const getSizeScale = (width: number, height: number): number => {
  const widthScale = clamp(
    (width - FOCUS_FLOATING_SIZE_LIMITS.minWidth) /
      (FOCUS_FLOATING_SIZE_LIMITS.maxWidth - FOCUS_FLOATING_SIZE_LIMITS.minWidth),
    0,
    1,
  );
  const heightScale = clamp(
    (height - FOCUS_FLOATING_SIZE_LIMITS.minHeight) /
      (FOCUS_FLOATING_SIZE_LIMITS.maxHeight - FOCUS_FLOATING_SIZE_LIMITS.minHeight),
    0,
    1,
  );

  return clamp((widthScale + heightScale) / 2, 0, 1);
};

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
  paddingInline: number;
  paddingBlock: number;
  targetHeight: number;
  targetFontSize: number;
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

  if (width <= 250 && height >= 128) {
    return 'stack';
  }

  if (width <= 280 && height >= 156 && aspectRatio <= 1.75) {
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
  scale: number,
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
    }[timeSize] + roundedLerp(0, 2, scale);
  }

  if (layout === 'stack') {
    return base - 1 + roundedLerp(0, 4, scale);
  }

  return base + roundedLerp(0, 5, scale);
};

const buildLayoutBoxMetrics = (
  layout: FocusFloatingResponsiveLayout,
  width: number,
  height: number,
  showTargetName: boolean,
) => {
  const scale = getSizeScale(width, height);

  if (layout === 'bar') {
    const barScale = height <= 80 ? 0 : scale;
    return {
      scale: barScale,
      paddingInline: roundedLerp(8, 12, barScale),
      paddingBlock: roundedLerp(7, 9, barScale),
      targetHeight: showTargetName ? roundedLerp(18, 22, barScale) : 0,
      targetFontSize: roundedLerp(12, 13, barScale),
      actionSize: roundedLerp(26, 30, barScale),
      gap: roundedLerp(6, 8, barScale),
    };
  }

  if (layout === 'stack') {
    const stackScale = clamp((height - 136) / 84, 0, 1);
    return {
      scale,
      paddingInline: roundedLerp(12, 16, stackScale),
      paddingBlock: roundedLerp(6, 11, stackScale),
      targetHeight: showTargetName ? roundedLerp(16, 20, stackScale) : 0,
      targetFontSize: roundedLerp(11, 13, stackScale),
      actionSize: roundedLerp(26, 34, stackScale),
      gap: roundedLerp(4, 8, stackScale),
    };
  }

  return {
    scale,
    paddingInline: roundedLerp(10, 14, scale),
    paddingBlock: roundedLerp(9, 13, scale),
    targetHeight: showTargetName ? roundedLerp(20, 24, scale) : 0,
    targetFontSize: roundedLerp(12, 14, scale),
    actionSize: roundedLerp(28, 34, scale),
    gap: roundedLerp(8, 11, scale),
  };
};

const getRingSize = (
  layout: FocusFloatingResponsiveLayout,
  width: number,
  height: number,
  hasSecondaryText: boolean,
  box: ReturnType<typeof buildLayoutBoxMetrics>,
): number => {
  if (layout === 'bar') {
    if (height <= 80) {
      return 56;
    }

    return Math.round(clamp(height - (hasSecondaryText ? 26 : 24), 60, 86));
  }

  if (layout === 'stack') {
    const textBudget = box.targetHeight + box.gap * 2;
    const availableRingHeight = (
      height -
      box.paddingBlock * 2 -
      box.actionSize -
      textBudget
    );
    const availableRingWidth = width - box.paddingInline * 2;

    return Math.round(clamp(
      Math.min(availableRingWidth, availableRingHeight),
      54,
      116,
    ));
  }

  const contentReserveWidth = roundedLerp(128, 160, box.scale);
  const standardRingMax = roundedLerp(108, 142, box.scale);

  return Math.round(clamp(
    Math.min(
      width - box.paddingInline * 2 - contentReserveWidth,
      height - box.paddingBlock * 2,
    ),
    66,
    standardRingMax,
  ));
};

export const buildFocusFloatingResponsiveMetrics = (
  settings: FocusFloatingDisplaySettings,
  options: FocusFloatingResponsiveMetricOptions,
): FocusFloatingResponsiveMetrics => {
  const { width, height } = getFocusFloatingWindowSize(settings);
  const responsiveLayout = getFocusFloatingResponsiveLayout(settings);
  const density = getDensity(responsiveLayout, height);
  const box = buildLayoutBoxMetrics(
    responsiveLayout,
    width,
    height,
    options.showTargetName,
  );
  const ringSize = getRingSize(
    responsiveLayout,
    width,
    height,
    options.hasSecondaryText,
    box,
  );
  const basePrimaryFontSize = getBasePrimaryFontSize(
    responsiveLayout,
    options.timeSize,
    box.scale,
  );
  const estimatedCharacterCount = Math.max(1, options.primaryText.trim().length);
  const compactBarDualClock = responsiveLayout === 'bar' && height <= 80 && options.hasSecondaryText;
  const roomyBarDualClock = responsiveLayout === 'bar' && height > 80 && options.hasSecondaryText;
  const cappedBasePrimaryFontSize = compactBarDualClock
    ? Math.min(basePrimaryFontSize, 12)
    : roomyBarDualClock
      ? Math.min(basePrimaryFontSize, 13)
      : basePrimaryFontSize;
  const ringInnerDiameter = Math.max(36, Math.round(ringSize * (74 / 86) - 4));
  const maxReadableTimeWidth = responsiveLayout === 'bar'
    ? Math.min(roundedLerp(78, 90, box.scale), ringInnerDiameter)
    : responsiveLayout === 'stack'
      ? Math.min(width - box.paddingInline * 2, ringInnerDiameter)
      : Math.min(width - ringSize - box.paddingInline * 2 - 22, ringInnerDiameter);
  const rawPrimaryMaxWidth = Math.max(
    36,
    Math.round(Math.min(width - box.paddingInline * 2, ringInnerDiameter, maxReadableTimeWidth)),
  );
  const longClockTightRing = ringSize <= 72 && estimatedCharacterCount >= 8;
  const primaryMaxWidth = Math.min(rawPrimaryMaxWidth, ringInnerDiameter);
  const minPrimaryFontSize = longClockTightRing ? 10 : 12;
  const fittedFontSize = primaryMaxWidth / (estimatedCharacterCount * 0.58);
  const primaryFontSize = Math.max(minPrimaryFontSize, Math.floor(clamp(
    Math.min(cappedBasePrimaryFontSize, fittedFontSize),
    minPrimaryFontSize,
    cappedBasePrimaryFontSize,
  )));

  return {
    responsiveLayout,
    density,
    ringSize,
    primaryFontSize,
    secondaryFontSize: compactBarDualClock || roomyBarDualClock
      ? 9
      : responsiveLayout === 'bar'
        ? roundedLerp(10, 11, box.scale)
        : density === 'comfortable'
          ? 12
          : 10,
    statusFontSize: compactBarDualClock || roomyBarDualClock
      ? 9
      : responsiveLayout === 'bar'
        ? roundedLerp(10, 11, box.scale)
        : density === 'comfortable'
          ? 12
          : 10,
    actionSize: box.actionSize,
    gap: box.gap,
    paddingInline: box.paddingInline,
    paddingBlock: box.paddingBlock,
    targetHeight: box.targetHeight,
    targetFontSize: box.targetFontSize,
    primaryMaxWidth,
  };
};
