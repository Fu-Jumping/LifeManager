import focusTimerBackground from '../../assets/figma-greenhouse/focus/focustimerbackground.png';
import { resolveAppAssetUrl } from '../../utils/urlUtils';
import type { FocusBackgroundItem } from './types';

export const FOCUS_PLANT_BACKGROUND_ID = 'default-focus-plant-background';
export const FOCUS_HOURGLASS_BACKGROUND_ID = 'default-focus-hourglass-background';
export const LEGACY_FOCUS_DEFAULT_BACKGROUND_ID = 'default-focus-background';

export const DEFAULT_FOCUS_BACKGROUNDS: FocusBackgroundItem[] = [
  {
    id: FOCUS_PLANT_BACKGROUND_ID,
    name: '植物温室',
    path: focusTimerBackground,
  },
  {
    id: FOCUS_HOURGLASS_BACKGROUND_ID,
    name: '沙漏背景',
    path: resolveAppAssetUrl('Defaultpicture.jpg'),
  },
];

export const normalizeFocusBackgroundId = (id: string): string => {
  return id === LEGACY_FOCUS_DEFAULT_BACKGROUND_ID ? FOCUS_PLANT_BACKGROUND_ID : id;
};

export const getDefaultFocusBackgroundId = (): string | null => {
  return DEFAULT_FOCUS_BACKGROUNDS[0]?.id || null;
};

export const getFocusBackgroundAssetName = (url: string | null | undefined): string => {
  const value = String(url || '');
  if (!value) return 'none';
  if (value.includes('focustimerbackground.png')) return 'focustimerbackground.png';
  if (value.includes('Defaultpicture.jpg')) return 'Defaultpicture.jpg';
  return 'custom';
};
