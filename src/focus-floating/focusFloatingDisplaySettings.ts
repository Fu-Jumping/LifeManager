import type {
  FocusFloatingDisplaySettings,
  FocusFloatingLayoutPreset,
  FocusFloatingResponsiveLayout,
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

  if (height <= 88) {
    return 'bar';
  }

  if (width <= 240 && height >= 132) {
    return 'stack';
  }

  return 'standard';
};
