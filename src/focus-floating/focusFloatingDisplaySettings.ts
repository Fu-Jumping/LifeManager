import type {
  FocusFloatingDisplaySettings,
  FocusFloatingLayoutPreset,
} from '../types';

export const DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS: FocusFloatingDisplaySettings = {
  layoutPreset: 'standard',
  showTargetName: true,
};

export const FOCUS_FLOATING_LAYOUT_SIZES: Record<
  FocusFloatingLayoutPreset,
  { width: number; height: number }
> = {
  compact: { width: 220, height: 96 },
  standard: { width: 260, height: 128 },
  bar: { width: 320, height: 72 },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const normalizeFocusFloatingLayoutPreset = (
  value: unknown,
): FocusFloatingLayoutPreset =>
  value === 'compact' || value === 'standard' || value === 'bar'
    ? value
    : DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.layoutPreset;

export const normalizeFocusFloatingDisplaySettings = (
  value: unknown,
): FocusFloatingDisplaySettings => {
  if (!isRecord(value)) {
    return { ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS };
  }

  return {
    layoutPreset: normalizeFocusFloatingLayoutPreset(value.layoutPreset),
    showTargetName: typeof value.showTargetName === 'boolean'
      ? value.showTargetName
      : DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS.showTargetName,
  };
};

export const getFocusFloatingLayoutSize = (
  layoutPreset: FocusFloatingLayoutPreset,
) => FOCUS_FLOATING_LAYOUT_SIZES[normalizeFocusFloatingLayoutPreset(layoutPreset)];
