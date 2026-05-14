import type { ResolvedThemeMode } from '../../types';

export type DailySummaryGardenTone = 'light' | 'dark';

export const resolveDailySummaryGardenTone = (
  theme: ResolvedThemeMode,
): DailySummaryGardenTone => (theme === 'soil' ? 'dark' : 'light');
