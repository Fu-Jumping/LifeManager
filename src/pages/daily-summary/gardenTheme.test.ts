import { describe, expect, it } from 'vitest';

import { resolveDailySummaryGardenTone } from './gardenTheme';

describe('resolveDailySummaryGardenTone', () => {
  it('maps soil to the dark garden tone', () => {
    expect(resolveDailySummaryGardenTone('soil')).toBe('dark');
  });

  it('maps non-soil themes to the light garden tone', () => {
    expect(resolveDailySummaryGardenTone('emerald')).toBe('light');
    expect(resolveDailySummaryGardenTone('sunrise')).toBe('light');
    expect(resolveDailySummaryGardenTone('sunset')).toBe('light');
    expect(resolveDailySummaryGardenTone('mist')).toBe('light');
    expect(resolveDailySummaryGardenTone('sky')).toBe('light');
  });
});
