import type { AppSettings, ResolvedThemeMode, TaskQuadrant, TaskScene, TaskStatus } from '../types';
import { resolveConfiguredTheme } from './startupTheme';

export const getDefaultTaskColorForTheme = (theme: ResolvedThemeMode): string => {
  switch (theme) {
    case 'mist':
      return '#64748b';
    case 'sunrise':
      return '#faad14';
    case 'emerald':
      return '#10b981';
    case 'sky':
      return '#0EA5E9';
    case 'sunset':
      return '#722ed1';
    case 'soil':
      return '#374151';
    default:
      return '#10b981';
  }
};

export const getDefaultTaskColorFromSettings = (
  settings?: Pick<AppSettings, 'general'> | null,
): string => getDefaultTaskColorForTheme(resolveConfiguredTheme(settings?.general?.theme));

export const getFallbackTaskScene = (): TaskScene => 'life';

export const getFallbackTaskQuadrant = (): TaskQuadrant => 'q2';

export const getFallbackTaskStatus = (): TaskStatus => 'todo';
