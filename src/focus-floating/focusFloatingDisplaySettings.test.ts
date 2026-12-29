import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  FOCUS_FLOATING_SIZE_LIMITS,
  type FocusFloatingResponsiveMetrics,
  buildFocusFloatingResponsiveMetrics,
  getFocusFloatingLayoutSize,
  getFocusFloatingResponsiveLayout,
  getFocusFloatingWindowSize,
  mergeFocusFloatingDisplaySettings,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';

type BudgetAwareMetrics = FocusFloatingResponsiveMetrics & {
  paddingBlock: number;
  targetHeight: number;
};

const buildDefaultMetrics = (
  width: number,
  height: number,
  primaryText = '00:00',
) => buildFocusFloatingResponsiveMetrics({
  layoutPreset: 'standard',
  showTargetName: true,
  width,
  height,
}, {
  primaryText,
  timeSize: 'normal',
  hasSecondaryText: false,
  showTargetName: true,
});

const buildMetrics = (
  width: number,
  height: number,
  showTargetName: boolean,
  primaryText = '00:00',
) => buildFocusFloatingResponsiveMetrics({
  layoutPreset: 'standard',
  showTargetName,
  width,
  height,
}, {
  primaryText,
  timeSize: 'normal',
  hasSecondaryText: false,
  showTargetName,
});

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
    })).toBe('bar');
    expect(getFocusFloatingResponsiveLayout({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 420,
      height: 128,
    })).toBe('bar');
  });

  it('builds responsive metrics from the actual floating window dimensions', () => {
    expect(buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    }, {
      primaryText: '25:00',
      timeSize: 'normal',
      hasSecondaryText: false,
      showTargetName: true,
    })).toEqual(expect.objectContaining({
      responsiveLayout: 'bar',
      density: 'compact',
    }));

    expect(buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 220,
      height: 160,
    }, {
      primaryText: '25:00',
      timeSize: 'normal',
      hasSecondaryText: false,
      showTargetName: true,
    })).toEqual(expect.objectContaining({
      responsiveLayout: 'stack',
      density: 'comfortable',
      actionSize: 28,
    }));

    expect(buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    }, {
      primaryText: '25:00',
      timeSize: 'normal',
      hasSecondaryText: false,
      showTargetName: true,
    })).toEqual(expect.objectContaining({
      responsiveLayout: 'standard',
      density: 'normal',
    }));
  });

  it('keeps the stacked three-row layout inside the available vertical budget', () => {
    const metrics = buildDefaultMetrics(220, 136) as BudgetAwareMetrics;

    expect(metrics.responsiveLayout).toBe('stack');
    const verticalBudget = (
      metrics.paddingBlock * 2 +
      metrics.ringSize +
      metrics.targetHeight +
      metrics.actionSize +
      metrics.gap * 2
    );

    expect(verticalBudget).toBeLessThanOrEqual(136);
  });

  it('keeps stacked controls inside the vertical budget when the target name is hidden', () => {
    const metrics = buildMetrics(220, 128, false) as BudgetAwareMetrics;

    expect(metrics.responsiveLayout).toBe('stack');
    const verticalBudget = (
      metrics.paddingBlock * 2 +
      metrics.ringSize +
      metrics.actionSize +
      metrics.gap * 2
    );

    expect(verticalBudget).toBeLessThanOrEqual(128);
  });

  it('scales ring, time, controls, and spacing up for larger floating-window dimensions', () => {
    const small = buildDefaultMetrics(220, 136);
    const large = buildDefaultMetrics(420, 220);

    expect(large.ringSize).toBeGreaterThan(small.ringSize);
    expect(large.primaryFontSize).toBeGreaterThan(small.primaryFontSize);
    expect(large.actionSize).toBeGreaterThan(small.actionSize);
    expect(large.gap).toBeGreaterThan(small.gap);
  });

  it('does not shrink visual elements when the same-width floating window gets taller', () => {
    const standard = buildDefaultMetrics(260, 128);
    const taller = buildDefaultMetrics(260, 180);

    expect(taller.ringSize).toBeGreaterThan(standard.ringSize);
    expect(taller.primaryFontSize).toBeGreaterThanOrEqual(standard.primaryFontSize);
    expect(taller.actionSize).toBeGreaterThanOrEqual(standard.actionSize);
  });

  it('uses a stacked layout for narrow-tall dimensions so controls get their own row', () => {
    const metrics = buildDefaultMetrics(260, 180);

    expect(metrics.responsiveLayout).toBe('stack');
    const verticalBudget = (
      metrics.paddingBlock * 2 +
      metrics.ringSize +
      metrics.targetHeight +
      metrics.actionSize +
      metrics.gap * 2
    );

    expect(verticalBudget).toBeLessThanOrEqual(180);
  });

  it('keeps standard-layout ring size scaling across standard custom dimensions', () => {
    const standard = buildDefaultMetrics(260, 128);
    const roomy = buildDefaultMetrics(320, 180);
    const large = buildDefaultMetrics(420, 220);

    expect(standard.responsiveLayout).toBe('standard');
    expect(roomy.responsiveLayout).toBe('standard');
    expect(large.responsiveLayout).toBe('standard');
    expect(roomy.ringSize).toBeGreaterThan(standard.ringSize);
    expect(large.ringSize).toBeGreaterThan(roomy.ringSize);
  });

  it('shrinks the primary time font to fit long real-clock text inside the ring', () => {
    const metrics = buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'compact',
      showTargetName: true,
      width: 220,
      height: 96,
    }, {
      primaryText: '12:59:59 PM',
      timeSize: 'large',
      hasSecondaryText: true,
      showTargetName: true,
    });

    expect(metrics.primaryMaxWidth).toBeGreaterThan(0);
    expect(metrics.primaryMaxWidth).toBeLessThanOrEqual(Math.round(metrics.ringSize * (74 / 86)));
    expect(metrics.primaryFontSize).toBe(10);
  });

  it('FHS-02: clamps primaryMaxWidth to ring inner diameter and shrinks 8-char and large 5-char clocks in bar layout', () => {
    const eightChar = buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 220,
      height: 72,
    }, {
      primaryText: '01:25:00',
      timeSize: 'normal',
      hasSecondaryText: false,
      showTargetName: true,
    });
    expect(eightChar.ringSize).toBe(56);
    expect(eightChar.primaryMaxWidth).toBeLessThanOrEqual(44);
    expect(eightChar.primaryFontSize).toBe(10);

    const largeFiveChar = buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    }, {
      primaryText: '25:00',
      timeSize: 'large',
      hasSecondaryText: false,
      showTargetName: true,
    });
    expect(largeFiveChar.primaryMaxWidth).toBeLessThanOrEqual(44);
    expect(largeFiveChar.primaryFontSize).toBeLessThanOrEqual(15);
    expect(largeFiveChar.primaryFontSize * '25:00'.length * 0.58)
      .toBeLessThanOrEqual(largeFiveChar.primaryMaxWidth + 1);
  });

  it('keeps long real-clock text within the primary time width at larger sizes', () => {
    const metrics = buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 420,
      height: 220,
    }, {
      primaryText: '12:59:59 PM',
      timeSize: 'large',
      hasSecondaryText: true,
      showTargetName: true,
    });

    expect(metrics.primaryFontSize * '12:59:59 PM'.length * 0.58)
      .toBeLessThanOrEqual(metrics.primaryMaxWidth + 1);
  });

  it('uses a 10px floor for >=9 char clock strings when ringSize <= 60 and tightens 220x72 both-mode metrics', () => {
    const metrics = buildFocusFloatingResponsiveMetrics({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 220,
      height: 72,
    }, {
      primaryText: '12:59:59 PM',
      timeSize: 'normal',
      hasSecondaryText: true,
      showTargetName: true,
    });

    expect(metrics.ringSize).toBe(56);
    expect(metrics.primaryFontSize).toBe(10);
    expect(metrics.secondaryFontSize).toBe(9);
    expect(metrics.statusFontSize).toBe(9);
  });
});
