import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  FOCUS_FLOATING_SIZE_LIMITS,
  getFocusFloatingLayoutSize,
  getFocusFloatingResponsiveLayout,
  getFocusFloatingWindowSize,
  mergeFocusFloatingDisplaySettings,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';

describe('focus floating display settings', () => {
  it('normalizes the standard preset with an explicit 260 by 128 window size', () => {
    expect(normalizeFocusFloatingDisplaySettings(null)).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    expect(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
  });

  it('backfills legacy preset-only settings with the matching preset size', () => {
    expect(normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'compact',
      showTargetName: false,
    })).toEqual({
      layoutPreset: 'compact',
      showTargetName: false,
      width: 220,
      height: 96,
    });
  });

  it('clamps custom width and height to supported desktop bounds', () => {
    expect(FOCUS_FLOATING_SIZE_LIMITS).toEqual({
      minWidth: 220,
      maxWidth: 420,
      minHeight: 72,
      maxHeight: 220,
    });

    expect(normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 999,
      height: 12,
    })).toEqual({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 72,
    });
  });

  it('resets the actual size when a preset is selected', () => {
    const current = normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 300,
      height: 160,
    });

    expect(mergeFocusFloatingDisplaySettings(current, { layoutPreset: 'bar' })).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });
  });

  it('returns the actual window size and responsive layout from normalized settings', () => {
    expect(getFocusFloatingLayoutSize('bar')).toEqual({ width: 320, height: 72 });
    expect(getFocusFloatingWindowSize({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 340,
      height: 88,
    })).toEqual({ width: 340, height: 88 });

    expect(getFocusFloatingResponsiveLayout({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    })).toBe('bar');
    expect(getFocusFloatingResponsiveLayout({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 160,
    })).toBe('stack');
    expect(getFocusFloatingResponsiveLayout({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    })).toBe('standard');
    expect(getFocusFloatingResponsiveLayout({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 128,
    })).toBe('standard');
  });
});
