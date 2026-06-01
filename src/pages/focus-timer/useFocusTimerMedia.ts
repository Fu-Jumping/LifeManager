import React from 'react';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { updateDeviceSettings } from '../../commands/settings';
import { ensureLocalMediaAuthorized, rememberAuthorizedLocalMedia } from '../../services/mediaAuthorization';
import {
  filePathToLifeManagerFileUrl,
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from '../../utils/urlUtils';
import {
  DEFAULT_FOCUS_BACKGROUNDS,
  getDefaultFocusBackgroundId,
  normalizeFocusBackgroundId,
} from './focusBackgroundAssets';
import type {
  FocusBackgroundItem,
  FocusNoiseItem,
  UseFocusTimerMediaResult,
} from './types';

type AudioMode = UseFocusTimerMediaResult['audioMode'];
type BgMode = UseFocusTimerMediaResult['bgMode'];

interface UseFocusTimerMediaOptions {
  initialVolume: number;
  onError: (message: string) => void;
  onImportFeedback: (title: string, added: number, skipped: Array<{ name: string; reason: string }>) => void;
}

const DEFAULT_BACKGROUNDS: FocusBackgroundItem[] = DEFAULT_FOCUS_BACKGROUNDS;

const DEFAULT_NOISES: FocusNoiseItem[] = [];

const readInitialBackgroundId = (): string | null => {
  const defaultId = getDefaultFocusBackgroundId();
  const savedSettings = localStorage.getItem('focusSettings');
  if (!savedSettings) return defaultId;

  try {
    const settings = JSON.parse(savedSettings) as {
      lastBgId?: string | null;
      backgroundCleared?: boolean;
    };
    if (!('lastBgId' in settings)) return defaultId;
    if (typeof settings.lastBgId === 'string' && settings.lastBgId) {
      return normalizeFocusBackgroundId(settings.lastBgId);
    }
    return defaultId;
  } catch {
    return defaultId;
  }
};

const resolveStoredBackgroundId = (
  settings: {
    lastBgId?: string | null;
    backgroundCleared?: boolean;
  },
  availableBackgrounds: FocusBackgroundItem[],
): string | null => {
  const defaultId = availableBackgrounds[0]?.id || null;
  if (!('lastBgId' in settings)) return defaultId;
  if (typeof settings.lastBgId === 'string' && settings.lastBgId) {
    const normalizedId = normalizeFocusBackgroundId(settings.lastBgId);
    return availableBackgrounds.some((background) => background.id === normalizedId)
      ? normalizedId
      : defaultId;
  }
  return defaultId;
};

const getBaseName = (path: string): string => {
  const parts = String(path).split(/[\\/]/);
  return parts[parts.length - 1] || path;
};

const getDirName = (path: string): string => {
  const value = String(path);
  const out = value.replace(/[\\/][^\\/]*$/, '');
  return out === value ? '' : out;
};

const isSupportedImagePath = (path: string): boolean => {
  const extension = /(?:\.([^.\\/]+))$/.exec(path)?.[1]?.toLowerCase();
  return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(extension || '');
};

const isSupportedAudioPath = (path: string): boolean => {
  const extension = /(?:\.([^.\\/]+))$/.exec(path)?.[1]?.toLowerCase();
  return ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(extension || '');
};

const uniqueName = (base: string, existingNames: Set<string>): string => {
  if (!existingNames.has(base)) return base;
  let index = 2;
  while (existingNames.has(`${base} (${index})`)) index += 1;
  return `${base} (${index})`;
};

const resolveCustomMediaUrl = (path: unknown): string => {
  if (typeof path !== 'string') return String(path ?? '');
  return resolveLocalMediaDisplayUrl(path);
};

export const useFocusTimerMedia = ({
  initialVolume,
  onError,
  onImportFeedback,
}: UseFocusTimerMediaOptions): UseFocusTimerMediaResult => {
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [backgrounds, setBackgrounds] = React.useState<FocusBackgroundItem[]>(DEFAULT_BACKGROUNDS);
  const [noises, setNoises] = React.useState<FocusNoiseItem[]>(DEFAULT_NOISES);
  const [currentBg, setCurrentBg] = React.useState<string | null>(() => readInitialBackgroundId());
  const [currentNoise, setCurrentNoise] = React.useState<string | null>(null);
  const [isPlayingNoise, setIsPlayingNoise] = React.useState(false);
  const [volume, setVolume] = React.useState(initialVolume);
  const [audioMode, setAudioMode] = React.useState<AudioMode>('single');
  const [bgMode, setBgMode] = React.useState<BgMode>('static');
  const [bgTimerInterval, setBgTimerInterval] = React.useState(1);
  const [cardOpacity, setCardOpacity] = React.useState(80);
  const [currentTime, setCurrentTime] = React.useState(dayjs());
  const [clockMode, setClockMode] = React.useState<'timer' | 'clock' | 'both'>('timer');
  const [clockFormat, setClockFormat] = React.useState('HH:mm:ss');
  const [fontFamily, setFontFamily] = React.useState("'JetBrains Mono', 'Roboto Mono', monospace");
  const [mediaSettingsLoaded, setMediaSettingsLoaded] = React.useState(false);

  const bgTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const onErrorRef = React.useRef(onError);
  const loadedAudioSourceRef = React.useRef<{ element: HTMLAudioElement | null; src: string | null }>({
    element: null,
    src: null,
  });

  React.useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  React.useEffect(() => {
    setVolume(initialVolume);
  }, [initialVolume]);

  React.useEffect(() => {
    let cancelled = false;

    const loadStoredMedia = async () => {
      let customBackgrounds: FocusBackgroundItem[] = [];
      const savedCustomBgs = localStorage.getItem('customBackgrounds');
      if (savedCustomBgs) {
        try {
          const parsed = JSON.parse(savedCustomBgs);
          customBackgrounds = Array.isArray(parsed) ? parsed : [];
        } catch (error) {
          console.error('Failed to load custom backgrounds', error);
        }
      }

      let customNoises: FocusNoiseItem[] = [];
      const savedCustomNoises = localStorage.getItem('customNoises');
      if (savedCustomNoises) {
        try {
          const parsed = JSON.parse(savedCustomNoises);
          customNoises = Array.isArray(parsed) ? parsed : [];
        } catch (error) {
          console.error('Failed to load custom noises', error);
        }
      }

      const legacySources = [...customBackgrounds, ...customNoises]
        .map((item) => item?.path)
        .filter((source): source is string => typeof source === 'string' && source.trim().length > 0);

      if (legacySources.length > 0) {
        try {
          await ensureLocalMediaAuthorized(legacySources);
        } catch (error) {
          console.error('Failed to authorize stored custom media roots', error);
        }
      }

      if (cancelled) return;

      const nextBackgrounds = [...DEFAULT_BACKGROUNDS, ...customBackgrounds];
      const nextNoises = [...DEFAULT_NOISES, ...customNoises];
      setBackgrounds(nextBackgrounds);
      setNoises(nextNoises);

      const savedSettings = localStorage.getItem('focusSettings');
      if (savedSettings) {
        try {
          const settings = JSON.parse(savedSettings) as {
            audioMode?: AudioMode;
            bgMode?: BgMode;
            bgTimerInterval?: number;
            lastBgId?: string | null;
            lastAudioId?: string | null;
            backgroundCleared?: boolean;
          };
          if (settings.audioMode) setAudioMode(settings.audioMode);
          if (settings.bgMode) setBgMode(settings.bgMode);
          if (settings.bgTimerInterval) setBgTimerInterval(settings.bgTimerInterval);
          setCurrentBg(resolveStoredBackgroundId(settings, nextBackgrounds));
          if ('lastAudioId' in settings && settings.lastAudioId) setCurrentNoise(settings.lastAudioId);
        } catch (error) {
          console.error('Failed to load focus settings', error);
          setCurrentBg(nextBackgrounds[0]?.id || null);
        }
      } else {
        setCurrentBg(nextBackgrounds[0]?.id || null);
      }

      setMediaSettingsLoaded(true);
    };

    void loadStoredMedia();

    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    const savedDisplaySettings = localStorage.getItem('focusDisplaySettings');
    if (!savedDisplaySettings) return;
    try {
      const settings = JSON.parse(savedDisplaySettings) as {
        clockMode?: 'timer' | 'clock' | 'both';
        clockFormat?: string;
        fontFamily?: string;
      };
      if (settings.clockMode) setClockMode(settings.clockMode);
      if (settings.clockFormat) setClockFormat(settings.clockFormat);
      if (settings.fontFamily) setFontFamily(settings.fontFamily);
    } catch (error) {
      console.error('Failed to load display settings', error);
    }
  }, []);

  React.useEffect(() => {
    localStorage.setItem('focusDisplaySettings', JSON.stringify({ clockMode, clockFormat, fontFamily }));
  }, [clockFormat, clockMode, fontFamily]);

  React.useEffect(() => {
    if (!mediaSettingsLoaded) return;
    localStorage.setItem('focusSettings', JSON.stringify({
      audioMode,
      bgMode,
      bgTimerInterval,
      lastBgId: currentBg,
      backgroundCleared: currentBg === null,
      lastAudioId: currentNoise,
    }));
  }, [audioMode, bgMode, bgTimerInterval, currentBg, currentNoise, mediaSettingsLoaded]);

  React.useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const syncToSecond = () => {
      const delay = 1000 - dayjs().millisecond();
      timeoutId = setTimeout(() => {
        setCurrentTime(dayjs());
        intervalId = setInterval(() => setCurrentTime(dayjs()), 1000);
      }, delay);
    };

    syncToSecond();

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  React.useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, volume / 100));
    }
  }, [volume]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlayingNoise && currentNoise) {
      const noisePath = noises.find((noise) => noise.id === currentNoise)?.path;
      if (!noisePath) return;
      const desiredSrc = resolveCustomMediaUrl(noisePath);
      const loadedSource = loadedAudioSourceRef.current;
      if (loadedSource.element !== audio || loadedSource.src !== desiredSrc) {
        audio.src = desiredSrc;
        loadedAudioSourceRef.current = { element: audio, src: desiredSrc };
      }
      if (audio.paused) {
        audio.play().catch((error: unknown) => {
          const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
          if (name === 'AbortError') return;
          console.error('Autoplay prevented:', error);
          setIsPlayingNoise(false);
          onErrorRef.current('无法播放所选背景音，请重新导入。');
        });
      }
    } else {
      audio.pause();
    }
  }, [currentNoise, isPlayingNoise, noises]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const handleAudioEnded = () => {
      if (!currentNoise) return;
      if (audioMode === 'single') {
        audio.currentTime = 0;
        void audio.play();
        return;
      }
      if (noises.length === 0) return;
      const currentIndex = noises.findIndex((noise) => noise.id === currentNoise);
      const nextIndex = audioMode === 'random'
        ? Math.floor(Math.random() * noises.length)
        : (currentIndex + 1) % noises.length;
      setCurrentNoise(noises[nextIndex]?.id || null);
    };
    audio.addEventListener('ended', handleAudioEnded);
    return () => audio.removeEventListener('ended', handleAudioEnded);
  }, [audioMode, currentNoise, noises]);

  React.useEffect(() => {
    if (bgTimerRef.current) clearInterval(bgTimerRef.current);
    if (bgMode === 'random_timer' && bgTimerInterval > 0) {
      bgTimerRef.current = setInterval(() => {
        if (backgrounds.length === 0) return;
        const next = backgrounds[Math.floor(Math.random() * backgrounds.length)];
        if (next) setCurrentBg(next.id);
      }, bgTimerInterval * 60 * 1000);
    }
    return () => {
      if (bgTimerRef.current) clearInterval(bgTimerRef.current);
    };
  }, [backgrounds, bgMode, bgTimerInterval]);

  const selectedAtmosphereBackgroundUrl = React.useMemo(() => {
    if (!currentBg) return null;
    const item = backgrounds.find((background) => background.id === currentBg);
    if (!item?.path) return null;
    return resolveCustomMediaUrl(item.path);
  }, [backgrounds, currentBg]);

  const makeThumbUrl = React.useCallback((src: string, size = 128) => toLifeManagerThumbnailUrl(src, size), []);

  const playNoise = React.useCallback((noiseId: string) => {
    setCurrentNoise(noiseId);
    setIsPlayingNoise(true);
  }, []);

  const pauseNoise = React.useCallback(() => {
    audioRef.current?.pause();
    setIsPlayingNoise(false);
  }, []);

  const startNoise = React.useCallback(() => {
    if (noises.length === 0) {
      setIsPlayingNoise(false);
      onError('请先导入背景音');
      return;
    }
    const validCurrent = currentNoise && noises.some((noise) => noise.id === currentNoise);
    const nextId = validCurrent ? currentNoise : noises[0].id;
    playNoise(nextId);
  }, [currentNoise, noises, onError, playNoise]);

  const nextTrack = React.useCallback(() => {
    if (noises.length === 0) return;
    let nextIndex = 0;
    if (currentNoise) {
      const currentIndex = noises.findIndex((noise) => noise.id === currentNoise);
      if (audioMode === 'random' && noises.length > 1) {
        do {
          nextIndex = Math.floor(Math.random() * noises.length);
        } while (nextIndex === currentIndex);
      } else {
        nextIndex = (currentIndex + 1) % noises.length;
      }
    } else if (audioMode === 'random') {
      nextIndex = Math.floor(Math.random() * noises.length);
    }
    const next = noises[nextIndex];
    if (next) playNoise(next.id);
  }, [audioMode, currentNoise, noises, playNoise]);

  const randomBackground = React.useCallback(() => {
    if (backgrounds.length === 0) return;
    const next = backgrounds[Math.floor(Math.random() * backgrounds.length)];
    if (next) setCurrentBg(next.id);
  }, [backgrounds]);

  const randomNoise = React.useCallback(() => {
    if (noises.length === 0) return;
    const next = noises[Math.floor(Math.random() * noises.length)];
    if (next) playNoise(next.id);
  }, [noises, playNoise]);

  const addBackgroundsFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const existingPaths = new Set(backgrounds.map((background) => resolveCustomMediaUrl(background.path)));
    const existingNames = new Set(backgrounds.map((background) => background.name));
    const next = [...backgrounds];
    let added = 0;

    for (const path of filePaths) {
      const name = getBaseName(path);
      if (!isSupportedImagePath(path)) {
        skipped.push({ name, reason: '不支持的图片格式' });
        continue;
      }
      const storedUrl = filePathToLifeManagerFileUrl(path);
      const displayUrl = resolveCustomMediaUrl(storedUrl);
      if (existingPaths.has(displayUrl)) {
        skipped.push({ name, reason: '已在素材库中' });
        continue;
      }
      const finalName = uniqueName(name, existingNames);
      existingNames.add(finalName);
      existingPaths.add(displayUrl);
      next.push({ id: uuidv4(), name: finalName, path: storedUrl, isCustom: true });
      added += 1;
    }

    setBackgrounds(next);
    localStorage.setItem('customBackgrounds', JSON.stringify(next.filter((background) => background.isCustom)));
    if (baseDir) localStorage.setItem('focusImportLastPathBg', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) localStorage.setItem('focusImportLastPathBg', dir);
    }
    return { added, skipped };
  }, [backgrounds]);

  const addNoisesFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const existingPaths = new Set(noises.map((noise) => resolveCustomMediaUrl(noise.path)));
    const existingNames = new Set(noises.map((noise) => noise.name));
    const next = [...noises];
    let added = 0;

    for (const path of filePaths) {
      const name = getBaseName(path);
      if (!isSupportedAudioPath(path)) {
        skipped.push({ name, reason: '不支持的音频格式' });
        continue;
      }
      const storedUrl = filePathToLifeManagerFileUrl(path);
      const displayUrl = resolveCustomMediaUrl(storedUrl);
      if (existingPaths.has(displayUrl)) {
        skipped.push({ name, reason: '已在素材库中' });
        continue;
      }
      const finalName = uniqueName(name, existingNames);
      existingNames.add(finalName);
      existingPaths.add(displayUrl);
      next.push({ id: uuidv4(), name: finalName, path: storedUrl, isCustom: true });
      added += 1;
    }

    setNoises(next);
    localStorage.setItem('customNoises', JSON.stringify(next.filter((noise) => noise.isCustom)));
    if (baseDir) localStorage.setItem('focusImportLastPathAudio', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) localStorage.setItem('focusImportLastPathAudio', dir);
    }
    return { added, skipped };
  }, [noises]);

  const importMedia = React.useCallback(async (kind: 'background' | 'audio', mode: 'files' | 'folder') => {
    const lastKey = kind === 'background' ? 'focusImportLastPathBg' : 'focusImportLastPathAudio';
    const defaultPath = localStorage.getItem(lastKey) || undefined;
    if (!window.electronAPI?.selectMedia) {
      onError('导入功能仅在桌面端可用');
      return;
    }
    const result = await window.electronAPI.selectMedia({ kind, mode, defaultPath });
    if (!result || result.canceled) return;
    rememberAuthorizedLocalMedia(result.filePaths);
    const importResult = kind === 'background'
      ? addBackgroundsFromPaths(result.filePaths, result.baseDir)
      : addNoisesFromPaths(result.filePaths, result.baseDir);
    onImportFeedback(kind === 'background' ? '背景图导入结果' : '背景音导入结果', importResult.added, importResult.skipped);
  }, [addBackgroundsFromPaths, addNoisesFromPaths, onError, onImportFeedback]);

  const removeBackground = React.useCallback((id: string) => {
    if (DEFAULT_FOCUS_BACKGROUNDS.some((background) => background.id === id)) {
      setCurrentBg(getDefaultFocusBackgroundId());
      return;
    }
    setBackgrounds((prev) => {
      const next = prev.filter((background) => background.id !== id);
      localStorage.setItem('customBackgrounds', JSON.stringify(next.filter((background) => background.isCustom)));
      return next;
    });
    setCurrentBg((prev) => (prev === id ? getDefaultFocusBackgroundId() : prev));
  }, []);

  const removeNoise = React.useCallback((id: string) => {
    setNoises((prev) => {
      const next = prev.filter((noise) => noise.id !== id);
      localStorage.setItem('customNoises', JSON.stringify(next.filter((noise) => noise.isCustom)));
      return next;
    });
    setCurrentNoise((prev) => {
      if (prev !== id) return prev;
      pauseNoise();
      return null;
    });
  }, [pauseNoise]);

  const commitVolume = React.useCallback((nextVolume: number) => {
    setVolume(nextVolume);
    void updateDeviceSettings({
      focus: {
        sounds: {
          volume: nextVolume,
        },
      },
    }).catch((error) => {
      console.error('Failed to save volume setting', error);
    });
  }, []);

  return {
    audioRef,
    backgrounds,
    noises,
    currentBg,
    currentNoise,
    isPlayingNoise,
    volume,
    audioMode,
    bgMode,
    bgTimerInterval,
    cardOpacity,
    clockMode,
    clockFormat,
    fontFamily,
    currentTime,
    selectedAtmosphereBackgroundUrl,
    makeThumbUrl,
    setCurrentBg,
    setCurrentNoise,
    setVolume: commitVolume,
    setAudioMode,
    setBgMode,
    setBgTimerInterval,
    setCardOpacity,
    setClockMode,
    setClockFormat,
    setFontFamily,
    startNoise,
    pauseNoise,
    playNoise,
    nextTrack,
    randomBackground,
    randomNoise,
    importMedia,
    removeBackground,
    removeNoise,
  };
};
