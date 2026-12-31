import React from 'react';
import { v4 as uuidv4 } from 'uuid';
import { safeLocalStorageSetItem } from '../../utils/storage';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { clampAudioVolume } from '../../utils/audioVolume';

const isValidCustomMediaItem = (
  value: unknown,
): value is { id: string; name: string; path: string; isCustom?: boolean } => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' && record.id.trim().length > 0
    && typeof record.name === 'string' && record.name.trim().length > 0
    && typeof record.path === 'string' && record.path.trim().length > 0
  );
};

const normalizeBgTimerInterval = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(1 / 60, Math.min(999, value));
};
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
import { subscribeFocusBackgroundProbe } from './preloadFocusBackground';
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

const safeLocalStorageGetItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const readInitialBackgroundId = (): string | null => {
  const defaultId = getDefaultFocusBackgroundId();
  const savedSettings = safeLocalStorageGetItem('focusSettings');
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
  const defaultId = getDefaultFocusBackgroundId();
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
  const [isMuted, setIsMuted] = React.useState(false);
  const [volume, setVolumeState] = React.useState(initialVolume);
  const volumeSeqRef = React.useRef(0);
  const confirmedVolumeSeqRef = React.useRef(0);
  const volumeInFlightRef = React.useRef(0);
  const confirmedVolumeRef = React.useRef(initialVolume);
  const latestInitialVolumeRef = React.useRef(initialVolume);
  const isDraggingVolumeRef = React.useRef(false);
  const pendingExternalVolumeSyncRef = React.useRef(false);
  const [audioMode, setAudioMode] = React.useState<AudioMode>('single');
  const [bgMode, setBgMode] = React.useState<BgMode>('static');
  const [bgTimerInterval, setBgTimerInterval] = React.useState(1);
  const [cardOpacity, setCardOpacity] = React.useState(80);
  const [mediaSettingsLoaded, setMediaSettingsLoaded] = React.useState(false);
  const [brokenBgUrls, setBrokenBgUrls] = React.useState<Set<string>>(() => new Set());

  const bgTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const onErrorRef = React.useRef(onError);
  const importingMediaRef = React.useRef(false);
  const backgroundsRef = React.useRef(backgrounds);
  const noisesRef = React.useRef(noises);
  const brokenBgUrlsRef = React.useRef<Set<string>>(new Set());
  const notifiedBrokenBgUrlsRef = React.useRef<Set<string>>(new Set());
  const loadedAudioSourceRef = React.useRef<{ element: HTMLAudioElement | null; src: string | null }>({
    element: null,
    src: null,
  });
  const releasingAudioRef = React.useRef(false);

  const releaseAudioHandle = React.useCallback((target?: HTMLAudioElement | null) => {
    const el = target ?? audioRef.current ?? loadedAudioSourceRef.current.element;
    loadedAudioSourceRef.current = { element: null, src: null };
    if (!el) return;
    releasingAudioRef.current = true;
    try {
      el.pause();
      el.removeAttribute?.('src');
      el.load?.();
    } finally {
      releasingAudioRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    backgroundsRef.current = backgrounds;
  }, [backgrounds]);

  React.useEffect(() => {
    noisesRef.current = noises;
  }, [noises]);

  React.useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const applyVolumeState = React.useCallback((nextVolume: number) => {
    setVolumeState(nextVolume);
    if (audioRef.current) {
      audioRef.current.volume = clampAudioVolume(nextVolume, 50);
    }
  }, []);

  const setVolume = React.useCallback((
    nextVolume: number,
    options?: { dragging?: boolean },
  ) => {
    if (options?.dragging !== undefined) {
      isDraggingVolumeRef.current = options.dragging;
    }
    applyVolumeState(nextVolume);
  }, [applyVolumeState]);

  React.useEffect(() => {
    latestInitialVolumeRef.current = initialVolume;
    if (volumeInFlightRef.current > 0 || isDraggingVolumeRef.current) {
      pendingExternalVolumeSyncRef.current = true;
      return;
    }
    pendingExternalVolumeSyncRef.current = false;
    confirmedVolumeRef.current = initialVolume;
    applyVolumeState(initialVolume);
  }, [applyVolumeState, initialVolume]);

  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    const loadStoredMedia = async () => {
      let customBackgrounds: FocusBackgroundItem[] = [];
      const savedCustomBgs = safeLocalStorageGetItem('customBackgrounds');
      if (savedCustomBgs) {
        try {
          const parsed = JSON.parse(savedCustomBgs);
          customBackgrounds = Array.isArray(parsed)
            ? parsed.filter((item): item is FocusBackgroundItem => isValidCustomMediaItem(item))
            : [];
        } catch (error) {
          console.error('Failed to load custom backgrounds', error);
        }
      }

      let customNoises: FocusNoiseItem[] = [];
      const savedCustomNoises = safeLocalStorageGetItem('customNoises');
      if (savedCustomNoises) {
        try {
          const parsed = JSON.parse(savedCustomNoises);
          customNoises = Array.isArray(parsed)
            ? parsed.filter((item): item is FocusNoiseItem => isValidCustomMediaItem(item))
            : [];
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
      backgroundsRef.current = nextBackgrounds;
      noisesRef.current = nextNoises;
      setBackgrounds(nextBackgrounds);
      setNoises(nextNoises);

      const savedSettings = safeLocalStorageGetItem('focusSettings');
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
          if (settings.bgTimerInterval !== undefined) setBgTimerInterval(normalizeBgTimerInterval(settings.bgTimerInterval));
          setCurrentBg(resolveStoredBackgroundId(settings, nextBackgrounds));
          if ('lastAudioId' in settings && settings.lastAudioId && nextNoises.some((noise) => noise.id === settings.lastAudioId)) {
            setCurrentNoise(settings.lastAudioId);
          }
        } catch (error) {
          console.error('Failed to load focus settings', error);
          setCurrentBg(getDefaultFocusBackgroundId());
        }
      } else {
        setCurrentBg(getDefaultFocusBackgroundId());
      }

      setMediaSettingsLoaded(true);
    };

    void loadStoredMedia();

    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!mediaSettingsLoaded) return;
    safeLocalStorageSetItem('focusSettings', JSON.stringify({
      audioMode,
      bgMode,
      bgTimerInterval: normalizeBgTimerInterval(bgTimerInterval),
      lastBgId: currentBg,
      backgroundCleared: currentBg === null,
      lastAudioId: currentNoise,
    }));
  }, [audioMode, bgMode, bgTimerInterval, currentBg, currentNoise, mediaSettingsLoaded]);

  React.useEffect(() => {
    const audio = audioRef.current;
    return () => {
      mountedRef.current = false;
      releaseAudioHandle(audio);
    };
  }, [releaseAudioHandle]);

  React.useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = clampAudioVolume(volume, 50);
    }
  }, [volume]);

  React.useEffect(() => {
    let cancelled = false;
    const audio = audioRef.current;
    if (!audio) return undefined;
    audio.muted = isMuted;
    if (isPlayingNoise && !isMuted && currentNoise) {
      const noisePath = noises.find((noise) => noise.id === currentNoise)?.path;
      if (!noisePath) {
        releaseAudioHandle(audio);
        setIsPlayingNoise(false);
        return undefined;
      }
      const desiredSrc = resolveCustomMediaUrl(noisePath);
      const loadedSource = loadedAudioSourceRef.current;
      const shouldReload =
        loadedSource.element !== audio
        || loadedSource.src !== desiredSrc
        || Boolean(audio.error);
      if (shouldReload) {
        audio.src = desiredSrc;
        if (audio.error && typeof audio.load === 'function') {
          audio.load();
        }
        loadedAudioSourceRef.current = { element: audio, src: desiredSrc };
      }
      if (shouldReload || audio.paused) {
        audio.play().catch((error: unknown) => {
          if (cancelled || !mountedRef.current) return;
          const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
          if (name === 'AbortError') return;
          loadedAudioSourceRef.current = { element: null, src: null };
          console.error('Autoplay prevented:', error);
          setIsPlayingNoise(false);
          onErrorRef.current('无法播放所选背景音，请重新导入。');
        });
      }
    } else {
      audio.pause();
    }
    return () => {
      cancelled = true;
    };
  }, [currentNoise, isMuted, isPlayingNoise, noises, releaseAudioHandle]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const handleAudioError = () => {
      if (!mountedRef.current || releasingAudioRef.current) return;
      releaseAudioHandle(audio);
      setIsPlayingNoise(false);
      onErrorRef.current('背景音文件加载失败，请确认文件存在后重新导入。');
    };
    const replayCurrent = () => {
      audio.currentTime = 0;
      void Promise.resolve(audio.play()).catch((error: unknown) => {
        if (!mountedRef.current) return;
        const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
        if (name === 'AbortError') return;
        loadedAudioSourceRef.current = { element: null, src: null };
        setIsPlayingNoise(false);
        onErrorRef.current('无法继续播放背景音，请检查音频文件。');
      });
    };
    const handleAudioEnded = () => {
      if (!currentNoise) return;
      if (audioMode === 'single') {
        replayCurrent();
        return;
      }
      if (noises.length === 0) return;
      const currentIndex = noises.findIndex((noise) => noise.id === currentNoise);
      let nextIndex: number;
      if (audioMode === 'random') {
        if (noises.length > 1 && currentIndex >= 0) {
          do {
            nextIndex = Math.floor(Math.random() * noises.length);
          } while (nextIndex === currentIndex);
        } else {
          nextIndex = 0;
        }
      } else {
        nextIndex = currentIndex >= 0 ? (currentIndex + 1) % noises.length : 0;
      }
      const nextId = noises[nextIndex]?.id || null;
      if (!nextId) return;
      if (nextId === currentNoise) {
        replayCurrent();
        return;
      }
      setCurrentNoise(nextId);
    };
    audio.addEventListener('ended', handleAudioEnded);
    audio.addEventListener('error', handleAudioError);
    return () => {
      audio.removeEventListener('ended', handleAudioEnded);
      audio.removeEventListener('error', handleAudioError);
    };
  }, [audioMode, currentNoise, noises, releaseAudioHandle]);

  React.useEffect(() => {
    if (bgTimerRef.current) clearInterval(bgTimerRef.current);
    const safeMinutes = normalizeBgTimerInterval(bgTimerInterval);
    if (bgMode === 'random_timer' && safeMinutes > 0) {
      bgTimerRef.current = setInterval(() => {
        if (backgrounds.length === 0) return;
        setCurrentBg((prev) => {
          const available = backgrounds.filter(
            (background) => !brokenBgUrlsRef.current.has(resolveCustomMediaUrl(background.path)),
          );
          if (available.length === 0) return getDefaultFocusBackgroundId();
          const candidates = available.length > 1 && prev
            ? available.filter((background) => background.id !== prev)
            : available;
          const next = candidates[Math.floor(Math.random() * candidates.length)];
          return next ? next.id : getDefaultFocusBackgroundId();
        });
      }, safeMinutes * 60 * 1000);
    }
    return () => {
      if (bgTimerRef.current) clearInterval(bgTimerRef.current);
    };
  }, [backgrounds, bgMode, bgTimerInterval]);

  const activeCandidateBackgroundUrl = React.useMemo(() => {
    if (!currentBg) return null;
    const item = backgrounds.find((background) => background.id === currentBg);
    if (!item?.path) return null;
    return resolveCustomMediaUrl(item.path);
  }, [backgrounds, currentBg]);

  React.useEffect(() => {
    if (!activeCandidateBackgroundUrl || typeof Image === 'undefined') return undefined;
    if (brokenBgUrlsRef.current.has(activeCandidateBackgroundUrl)) {
      return undefined;
    }

    let cancelled = false;
    const probeUrl = activeCandidateBackgroundUrl;
    const probeBgId = currentBg;

    const unsubscribe = subscribeFocusBackgroundProbe(probeUrl, (ok) => {
      if (cancelled || !mountedRef.current) return;
      if (ok) {
        if (brokenBgUrlsRef.current.has(probeUrl)) {
          const next = new Set(brokenBgUrlsRef.current);
          next.delete(probeUrl);
          brokenBgUrlsRef.current = next;
          setBrokenBgUrls(next);
        }
        notifiedBrokenBgUrlsRef.current.delete(probeUrl);
        return;
      }
      if (!brokenBgUrlsRef.current.has(probeUrl)) {
        const next = new Set(brokenBgUrlsRef.current);
        next.add(probeUrl);
        brokenBgUrlsRef.current = next;
        setBrokenBgUrls(next);
      }
      if (!notifiedBrokenBgUrlsRef.current.has(probeUrl)) {
        notifiedBrokenBgUrlsRef.current.add(probeUrl);
        onErrorRef.current('背景图片加载失败，已回退到默认纸面');
      }
      setCurrentBg((prev) => (prev === probeBgId ? getDefaultFocusBackgroundId() : prev));
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [activeCandidateBackgroundUrl, currentBg]);

  const selectedAtmosphereBackgroundUrl = React.useMemo(() => {
    if (!activeCandidateBackgroundUrl) return null;
    if (brokenBgUrls.has(activeCandidateBackgroundUrl)) return null;
    return activeCandidateBackgroundUrl;
  }, [activeCandidateBackgroundUrl, brokenBgUrls]);

  const selectCurrentBg = React.useCallback((id: string | null) => {
    if (id) {
      const item = backgroundsRef.current.find((background) => background.id === id);
      if (item?.path) {
        const url = resolveCustomMediaUrl(item.path);
        if (brokenBgUrlsRef.current.has(url)) {
          const next = new Set(brokenBgUrlsRef.current);
          next.delete(url);
          brokenBgUrlsRef.current = next;
          setBrokenBgUrls(next);
        }
        notifiedBrokenBgUrlsRef.current.delete(url);
      }
    }
    setCurrentBg(id);
  }, []);

  const makeThumbUrl = React.useCallback((src: string, size = 128) => toLifeManagerThumbnailUrl(src, size), []);

  const playNoise = React.useCallback((noiseId: string) => {
    setCurrentNoise(noiseId);
    setIsMuted(false);
    setIsPlayingNoise(true);
  }, []);

  const pauseNoise = React.useCallback(() => {
    audioRef.current?.pause();
    setIsPlayingNoise(false);
  }, []);

  const startNoise = React.useCallback(() => {
    if (noises.length === 0) {
      setIsPlayingNoise(false);
      setIsMuted(false);
      onErrorRef.current('请先导入背景音');
      return;
    }
    const validCurrent = currentNoise && noises.some((noise) => noise.id === currentNoise);
    const nextId = validCurrent ? currentNoise : noises[0].id;
    playNoise(nextId);
  }, [currentNoise, noises, playNoise]);

  const toggleMute = React.useCallback((): 'muted' | 'unmuted' | 'started' | 'empty' => {
    if (noises.length === 0) {
      setIsMuted(false);
      setIsPlayingNoise(false);
      return 'empty';
    }
    if (isMuted) {
      setIsMuted(false);
      if (!isPlayingNoise) {
        const validCurrent = currentNoise && noises.some((noise) => noise.id === currentNoise);
        const nextId = validCurrent ? currentNoise : noises[0].id;
        setCurrentNoise(nextId);
        setIsPlayingNoise(true);
      }
      return 'unmuted';
    }
    if (isPlayingNoise) {
      setIsMuted(true);
      return 'muted';
    }
    const validCurrent = currentNoise && noises.some((noise) => noise.id === currentNoise);
    const nextId = validCurrent ? currentNoise : noises[0].id;
    setCurrentNoise(nextId);
    setIsMuted(false);
    setIsPlayingNoise(true);
    return 'started';
  }, [currentNoise, isMuted, isPlayingNoise, noises]);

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
    const available = backgrounds.filter(
      (background) => !brokenBgUrlsRef.current.has(resolveCustomMediaUrl(background.path)),
    );
    if (available.length === 0) {
      setCurrentBg(getDefaultFocusBackgroundId());
      return;
    }
    const candidates = available.length > 1 && currentBg
      ? available.filter((background) => background.id !== currentBg)
      : available;
    const next = candidates[Math.floor(Math.random() * candidates.length)];
    if (next) setCurrentBg(next.id);
  }, [backgrounds, currentBg]);

  const randomNoise = React.useCallback(() => {
    if (noises.length === 0) return;
    const next = noises[Math.floor(Math.random() * noises.length)];
    if (next) playNoise(next.id);
  }, [noises, playNoise]);

  const addBackgroundsFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const currentBackgrounds = backgroundsRef.current;
    const existingPaths = new Set(currentBackgrounds.map((background) => resolveCustomMediaUrl(background.path)));
    const existingNames = new Set(currentBackgrounds.map((background) => background.name));
    const next = [...currentBackgrounds];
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

    backgroundsRef.current = next;
    setBackgrounds(next);
    safeLocalStorageSetItem('customBackgrounds', JSON.stringify(next.filter((background) => background.isCustom)));
    if (baseDir) safeLocalStorageSetItem('focusImportLastPathBg', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) safeLocalStorageSetItem('focusImportLastPathBg', dir);
    }
    return { added, skipped };
  }, []);

  const addNoisesFromPaths = React.useCallback((filePaths: string[], baseDir: string | null) => {
    const skipped: Array<{ name: string; reason: string }> = [];
    const currentNoises = noisesRef.current;
    const existingPaths = new Set(currentNoises.map((noise) => resolveCustomMediaUrl(noise.path)));
    const existingNames = new Set(currentNoises.map((noise) => noise.name));
    const next = [...currentNoises];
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

    noisesRef.current = next;
    setNoises(next);
    safeLocalStorageSetItem('customNoises', JSON.stringify(next.filter((noise) => noise.isCustom)));
    if (baseDir) safeLocalStorageSetItem('focusImportLastPathAudio', baseDir);
    else if (filePaths.length > 0) {
      const dir = getDirName(filePaths[0]);
      if (dir) safeLocalStorageSetItem('focusImportLastPathAudio', dir);
    }
    return { added, skipped };
  }, []);

  const importMedia = React.useCallback(async (kind: 'background' | 'audio', mode: 'files' | 'folder') => {
    if (importingMediaRef.current) return;
    const lastKey = kind === 'background' ? 'focusImportLastPathBg' : 'focusImportLastPathAudio';
    const defaultPath = safeLocalStorageGetItem(lastKey) || undefined;
    if (!window.electronAPI?.selectMedia) {
      onErrorRef.current('导入功能仅在桌面端可用');
      return;
    }
    importingMediaRef.current = true;
    try {
      const result = await window.electronAPI.selectMedia({ kind, mode, defaultPath });
      if (!mountedRef.current || !result || result.canceled) return;
      const validPaths = Array.isArray(result.filePaths)
        ? result.filePaths.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : [];
      const baseDir = typeof result.baseDir === 'string' ? result.baseDir : null;
      if (validPaths.length > 0) {
        rememberAuthorizedLocalMedia(validPaths);
      }
      const importResult = kind === 'background'
        ? addBackgroundsFromPaths(validPaths, baseDir)
        : addNoisesFromPaths(validPaths, baseDir);
      onImportFeedback(kind === 'background' ? '背景图导入结果' : '背景音导入结果', importResult.added, importResult.skipped);
    } catch (error) {
      if (!mountedRef.current) return;
      console.error('Failed to import media:', error);
      onErrorRef.current(toAppUserFriendlyError(error, '导入素材失败，请重试'));
    } finally {
      importingMediaRef.current = false;
    }
  }, [addBackgroundsFromPaths, addNoisesFromPaths, onImportFeedback]);

  const removeBackground = React.useCallback((id: string) => {
    if (DEFAULT_FOCUS_BACKGROUNDS.some((background) => background.id === id)) {
      setCurrentBg(getDefaultFocusBackgroundId());
      return;
    }
    const removed = backgroundsRef.current.find((background) => background.id === id);
    if (removed?.path) {
      const removedUrl = resolveCustomMediaUrl(removed.path);
      if (brokenBgUrlsRef.current.has(removedUrl)) {
        const nextBroken = new Set(brokenBgUrlsRef.current);
        nextBroken.delete(removedUrl);
        brokenBgUrlsRef.current = nextBroken;
        setBrokenBgUrls(nextBroken);
      }
      notifiedBrokenBgUrlsRef.current.delete(removedUrl);
    }
    const next = backgroundsRef.current.filter((background) => background.id !== id);
    backgroundsRef.current = next;
    setBackgrounds(next);
    safeLocalStorageSetItem('customBackgrounds', JSON.stringify(next.filter((background) => background.isCustom)));
    setCurrentBg((prev) => (prev === id ? getDefaultFocusBackgroundId() : prev));
  }, []);

  const removeNoise = React.useCallback((id: string) => {
    const removed = noisesRef.current.find((noise) => noise.id === id);
    const next = noisesRef.current.filter((noise) => noise.id !== id);
    noisesRef.current = next;
    setNoises(next);
    safeLocalStorageSetItem('customNoises', JSON.stringify(next.filter((noise) => noise.isCustom)));
    if (next.length === 0) {
      setIsMuted(false);
    }
    const removedUrl = removed?.path ? resolveCustomMediaUrl(removed.path) : null;
    if (currentNoise === id || (removedUrl && loadedAudioSourceRef.current.src === removedUrl)) {
      setIsPlayingNoise(false);
      releaseAudioHandle();
      if (currentNoise === id) {
        setCurrentNoise(null);
      }
    }
  }, [currentNoise, releaseAudioHandle]);

  const commitVolume = React.useCallback(async (nextVolume: number) => {
    isDraggingVolumeRef.current = false;
    const seq = ++volumeSeqRef.current;
    volumeInFlightRef.current += 1;
    applyVolumeState(nextVolume);
    try {
      const result = await updateDeviceSettings({
        focus: {
          sounds: {
            volume: nextVolume,
          },
        },
      });
      const savedVolume = result?.settings?.focus?.sounds?.volume ?? nextVolume;
      if (seq > confirmedVolumeSeqRef.current) {
        confirmedVolumeSeqRef.current = seq;
        confirmedVolumeRef.current = savedVolume;
        pendingExternalVolumeSyncRef.current = false;
      }
      if (seq === volumeSeqRef.current && !isDraggingVolumeRef.current) {
        applyVolumeState(savedVolume);
      }
    } catch (error) {
      if (seq === volumeSeqRef.current && !isDraggingVolumeRef.current) {
        applyVolumeState(confirmedVolumeRef.current);
      }
      console.error('Failed to save volume setting', error);
      onErrorRef.current('保存背景音音量失败，已恢复原设置');
    } finally {
      volumeInFlightRef.current = Math.max(0, volumeInFlightRef.current - 1);
      if (
        volumeInFlightRef.current === 0
        && seq === volumeSeqRef.current
        && !isDraggingVolumeRef.current
        && pendingExternalVolumeSyncRef.current
        && latestInitialVolumeRef.current !== confirmedVolumeRef.current
      ) {
        pendingExternalVolumeSyncRef.current = false;
        confirmedVolumeRef.current = latestInitialVolumeRef.current;
        applyVolumeState(latestInitialVolumeRef.current);
      }
    }
  }, [applyVolumeState]);

  return {
    audioRef,
    backgrounds,
    noises,
    currentBg,
    currentNoise,
    isPlayingNoise,
    isMuted,
    volume,
    audioMode,
    bgMode,
    bgTimerInterval,
    cardOpacity,
    selectedAtmosphereBackgroundUrl,
    makeThumbUrl,
    setCurrentBg: selectCurrentBg,
    setCurrentNoise,
    setVolume,
    commitVolume,
    setAudioMode,
    setBgMode,
    setBgTimerInterval,
    setCardOpacity,
    startNoise,
    pauseNoise,
    toggleMute,
    playNoise,
    nextTrack,
    randomBackground,
    randomNoise,
    importMedia,
    removeBackground,
    removeNoise,
  };
};
