import type { AppSettings } from '../types';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { readSettingsSnapshot } from './settingsSnapshot';
import { showGlobalToast, type GlobalToastPayload } from './globalToast';
import { resolveAppAssetUrl } from '../utils/urlUtils';

interface FocusCompletionReminderDeps {
  readSettings?: () => Promise<AppSettings>;
  createAudio?: (src: string) => Pick<HTMLAudioElement, 'volume' | 'play'>;
  showToast?: (payload: GlobalToastPayload) => void;
}

const clampVolume = (value: unknown): number => {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 50;
  return Math.max(0, Math.min(1, numeric / 100));
};

export const notifyFocusSessionCompleted = async (
  snapshot: FocusSessionSnapshot,
  deps: FocusCompletionReminderDeps = {},
): Promise<void> => {
  if (snapshot.status !== 'completed' || snapshot.lastEvent !== 'completed') {
    return;
  }

  const {
    readSettings = readSettingsSnapshot,
    createAudio = (src) => new Audio(src),
    showToast = showGlobalToast,
  } = deps;

  const settings = await readSettings();

  if (settings.focus?.sounds?.enabled !== false) {
    const audio = createAudio(resolveAppAssetUrl('sounds/end.wav'));
    audio.volume = clampVolume(settings.focus?.sounds?.volume);
    await audio.play().catch(() => undefined);
  }

  showToast({
    type: 'success',
    content: '本次专注已完成',
    duration: 2,
  });
};

export const subscribeFocusCompletionReminder = (
  deps: FocusCompletionReminderDeps = {},
): (() => void) => {
  const api = window.electronAPI;
  if (!api?.focusSessionOnCompleted) {
    return () => undefined;
  }

  return api.focusSessionOnCompleted((snapshot) => {
    void notifyFocusSessionCompleted(snapshot, deps);
  });
};
