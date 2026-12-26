import { resolveAppAssetUrl } from '../../utils/urlUtils';
import type { FocusBackgroundItem } from './types';

// 预设 id 保持不变：老用户已保存的背景选择仍然指向同一个预设项。
export const FOCUS_HOURGLASS_BACKGROUND_ID = 'default-focus-hourglass-background';
export const LEGACY_FOCUS_DEFAULT_BACKGROUND_ID = 'default-focus-background';

// 纸面迁移后不再内置温室图片预设；用户导入的背景图与纸面光影预设仍可主动选择。
export const DEFAULT_FOCUS_BACKGROUNDS: FocusBackgroundItem[] = [
  {
    id: FOCUS_HOURGLASS_BACKGROUND_ID,
    name: '纸面光影',
    path: resolveAppAssetUrl('focus-paper-background.webp'),
  },
];

export const normalizeFocusBackgroundId = (id: string): string | null => {
  return id === LEGACY_FOCUS_DEFAULT_BACKGROUND_ID ? null : id;
};

// 纸面为默认皮肤：新装/清除背景不应用任何图片，用户仍可主动选择预设或导入图片。
export const getDefaultFocusBackgroundId = (): string | null => {
  return null;
};

export const getFocusBackgroundAssetName = (url: string | null | undefined): string => {
  const value = String(url || '');
  if (!value) return 'none';
  if (value.includes('focustimerbackground.png')) return 'focustimerbackground.png';
  if (value.includes('focus-paper-background.webp')) return 'focus-paper-background.webp';
  if (value.includes('focus-paper-background.png')) return 'focus-paper-background.png';
  if (value.includes('Defaultpicture.jpg')) return 'Defaultpicture.jpg';
  return 'custom';
};
