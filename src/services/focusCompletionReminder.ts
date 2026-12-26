import type { AppSettings } from '../types';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { readSettingsSnapshot } from './settingsSnapshot';
import { showGlobalToast, type GlobalToastPayload } from './globalToast';
import { resolveAppAssetUrl } from '../utils/urlUtils';
import { clampAudioVolume } from '../utils/audioVolume';

interface FocusCompletionReminderDeps {
  readSettings?: () => Promise<AppSettings>;
  createAudio?: (src: string) => Pick<HTMLAudioElement, 'volume' | 'play'>;
  showToast?: (payload: GlobalToastPayload) => void;
}

const defaultReminderAudioCache = new Map<string, HTMLAudioElement>();

const getCachedReminderAudio = (src: string): HTMLAudioElement => {
  const cached = defaultReminderAudioCache.get(src);
  if (cached) {
    cached.currentTime = 0;
    return cached;
  }
  const created = new Audio(src);
  defaultReminderAudioCache.set(src, created);
  return created;
};

const playReminderSfx = async (
  fileName: 'end' | 'break',
  readSettings: () => Promise<AppSettings>,
  customCreateAudio?: FocusCompletionReminderDeps['createAudio'],
): Promise<boolean> => {
  try {
    const settings = await readSettings();
    if (settings.focus?.sounds?.enabled === false) {
      return false;
    }
    const src = resolveAppAssetUrl(`sounds/${fileName}.ogg`);
    const audio = customCreateAudio
      ? customCreateAudio(src)
      : getCachedReminderAudio(src);
    if (customCreateAudio) {
      const el = audio as Partial<HTMLAudioElement>;
      if (typeof el.addEventListener === 'function') {
        const cleanup = () => {
          el.pause?.();
          el.removeAttribute?.('src');
          el.load?.();
        };
        el.addEventListener('ended', cleanup, { once: true });
        el.addEventListener('error', cleanup, { once: true });
      }
    }
    audio.volume = clampAudioVolume(settings.focus?.sounds?.volume, 50);
    await audio.play().catch(() => undefined);
    return true;
  } catch (error) {
    console.warn('[focusCompletionReminder] Failed to read settings or play reminder audio:', error);
    return false;
  }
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
    createAudio,
    showToast = showGlobalToast,
  } = deps;

  await playReminderSfx('end', readSettings, createAudio);

  showToast({
    type: 'success',
    content: '本次专注已完成',
    duration: 2,
  });
};

export const notifyFocusPhaseChanged = async (
  snapshot: FocusSessionSnapshot,
  deps: FocusCompletionReminderDeps = {},
): Promise<void> => {
  if (snapshot.lastEvent !== 'phase-changed') {
    return;
  }

  const {
    readSettings = readSettingsSnapshot,
    createAudio,
  } = deps;

  await playReminderSfx('break', readSettings, createAudio);
};

export const subscribeFocusCompletionReminder = (
  deps: FocusCompletionReminderDeps = {},
): (() => void) => {
  const api = window.electronAPI;
  const cleanups: Array<() => void> = [];
  if (api?.focusSessionOnCompleted) {
    cleanups.push(api.focusSessionOnCompleted((snapshot) => {
      void notifyFocusSessionCompleted(snapshot, deps).catch((error) => {
        console.warn('[focusCompletionReminder] Completion reminder failed:', error);
      });
    }));
  }
  if (api?.focusSessionOnPhaseChanged) {
    cleanups.push(api.focusSessionOnPhaseChanged((snapshot) => {
      void notifyFocusPhaseChanged(snapshot, deps).catch((error) => {
        console.warn('[focusCompletionReminder] Phase-changed reminder failed:', error);
      });
    }));
  }

  return () => {
    cleanups.forEach((cleanup) => cleanup());
  };
};
