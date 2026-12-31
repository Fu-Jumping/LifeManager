import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusTimerMedia } from './useFocusTimerMedia';

const createFakeAudio = () => {
  const assignedSrc: string[] = [];
  const listeners: Record<string, Set<() => void>> = {};
  const fakeAudio = {
    currentTime: 0,
    loop: false,
    paused: true,
    volume: 1,
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (!listeners[type]) listeners[type] = new Set();
      listeners[type].add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      listeners[type]?.delete(listener);
    }),
    dispatchEnded: () => {
      listeners.ended?.forEach((listener) => listener());
    },
    dispatchError: () => {
      listeners.error?.forEach((listener) => listener());
    },
    pause: vi.fn(() => {
      fakeAudio.paused = true;
    }),
    play: vi.fn(async () => {
      fakeAudio.paused = false;
    }),
    removeAttribute: vi.fn((name: string) => {
      if (name === 'src') assignedSrc.push('');
    }),
    load: vi.fn(),
    get src() {
      const latest = assignedSrc.at(-1);
      return latest ? `${latest}?browser-normalized=1` : '';
    },
    set src(value: string) {
      assignedSrc.push(value);
      fakeAudio.paused = true;
    },
    assignedSrc,
  };
  return fakeAudio;
};

describe('useFocusTimerMedia', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      'customNoises',
      JSON.stringify([
        {
          id: 'noise-rain',
          name: 'rain.mp3',
          path: 'E:\\Audio\\rain.mp3',
          isCustom: true,
        },
      ]),
    );
    window.electronAPI = {
      authorizeMediaPaths: vi.fn(async () => []),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('does not restart the current background audio when parent callbacks rerender', async () => {
    const onImportFeedback = vi.fn();
    const { result, rerender } = renderHook(
      ({ onError }: { onError: (message: string) => void }) => useFocusTimerMedia({
        initialVolume: 50,
        onError,
        onImportFeedback,
      }),
      { initialProps: { onError: vi.fn() } },
    );

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });

    const fakeAudio = createFakeAudio();
    act(() => {
      result.current.audioRef.current = fakeAudio as unknown as HTMLAudioElement;
      result.current.playNoise('noise-rain');
    });

    await waitFor(() => {
      expect(fakeAudio.play).toHaveBeenCalledTimes(1);
    });
    expect(fakeAudio.assignedSrc).toHaveLength(1);

    rerender({ onError: vi.fn() });

    expect(fakeAudio.assignedSrc).toHaveLength(1);
    expect(fakeAudio.play).toHaveBeenCalledTimes(1);
  });

  it('replays the single track on ended in sequence/random modes and avoids same track in multi-track random mode', async () => {
    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError: vi.fn(),
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });

    const fakeAudio = createFakeAudio();
    act(() => {
      result.current.audioRef.current = fakeAudio as unknown as HTMLAudioElement;
      result.current.setAudioMode('sequence');
      result.current.playNoise('noise-rain');
    });

    await waitFor(() => {
      expect(fakeAudio.play).toHaveBeenCalledTimes(1);
    });

    fakeAudio.currentTime = 42;
    act(() => {
      fakeAudio.dispatchEnded();
    });

    expect(fakeAudio.currentTime).toBe(0);
    expect(fakeAudio.play).toHaveBeenCalledTimes(2);

    act(() => {
      result.current.setAudioMode('random');
    });

    fakeAudio.currentTime = 15;
    act(() => {
      fakeAudio.dispatchEnded();
    });

    expect(fakeAudio.currentTime).toBe(0);
    expect(fakeAudio.play).toHaveBeenCalledTimes(3);
  });

  it('releases audio resources on unmount and cleanly stops active noise when removed', async () => {
    const { result, unmount } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError: vi.fn(),
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });

    const fakeAudio = createFakeAudio();
    act(() => {
      result.current.audioRef.current = fakeAudio as unknown as HTMLAudioElement;
      result.current.playNoise('noise-rain');
    });

    await waitFor(() => {
      expect(result.current.isPlayingNoise).toBe(true);
    });

    act(() => {
      result.current.removeNoise('noise-rain');
    });

    expect(result.current.currentNoise).toBeNull();
    expect(result.current.isPlayingNoise).toBe(false);
    expect(fakeAudio.pause).toHaveBeenCalled();
    expect(fakeAudio.removeAttribute).toHaveBeenCalledWith('src');
    expect(fakeAudio.load).toHaveBeenCalledTimes(1);

    unmount();
    expect(fakeAudio.pause).toHaveBeenCalled();
    expect(fakeAudio.removeAttribute).toHaveBeenCalledWith('src');
    expect(fakeAudio.load).toHaveBeenCalled();
  });

  it('T08-08: clears audio src and calls load immediately when media error fires', async () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError,
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });

    const fakeAudio = createFakeAudio();
    act(() => {
      result.current.audioRef.current = fakeAudio as unknown as HTMLAudioElement;
      result.current.playNoise('noise-rain');
    });

    await waitFor(() => {
      expect(fakeAudio.play).toHaveBeenCalledTimes(1);
    });

    act(() => {
      fakeAudio.dispatchError();
    });

    expect(result.current.isPlayingNoise).toBe(false);
    expect(fakeAudio.pause).toHaveBeenCalled();
    expect(fakeAudio.removeAttribute).toHaveBeenCalledWith('src');
    expect(fakeAudio.load).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('excludes currentBg in randomBackground when multiple backgrounds exist', async () => {
    localStorage.setItem(
      'customBackgrounds',
      JSON.stringify([
        { id: 'bg-custom-1', name: 'bg1.png', path: 'D:\\bg1.png', isCustom: true },
      ]),
    );
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);

    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError: vi.fn(),
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.backgrounds.length).toBeGreaterThanOrEqual(2);
    });

    const firstId = result.current.backgrounds[0].id;
    act(() => {
      result.current.setCurrentBg(firstId);
    });
    act(() => {
      result.current.randomBackground();
    });

    expect(result.current.currentBg).not.toBe(firstId);
    randomSpy.mockRestore();
  });

  it('B-26: tracks explicit isMuted separately from paused playback and empty library', async () => {
    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError: vi.fn(),
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });

    const fakeAudio = createFakeAudio();
    act(() => {
      result.current.audioRef.current = fakeAudio as unknown as HTMLAudioElement;
    });

    // Stopped by default -> NOT muted
    expect(result.current.isPlayingNoise).toBe(false);
    expect(result.current.isMuted).toBe(false);

    // Play -> toggleMute mutes without clearing isPlayingNoise
    act(() => {
      result.current.playNoise('noise-rain');
    });
    expect(result.current.isPlayingNoise).toBe(true);
    expect(result.current.isMuted).toBe(false);

    let outcome: string = '';
    act(() => {
      outcome = result.current.toggleMute();
    });
    expect(outcome).toBe('muted');
    expect(result.current.isMuted).toBe(true);
    expect(result.current.isPlayingNoise).toBe(true);

    // Unmute resumes
    act(() => {
      outcome = result.current.toggleMute();
    });
    expect(outcome).toBe('unmuted');
    expect(result.current.isMuted).toBe(false);

    // Pause does NOT set muted
    act(() => {
      result.current.pauseNoise();
    });
    expect(result.current.isPlayingNoise).toBe(false);
    expect(result.current.isMuted).toBe(false);
  });

  it('calls audio.play() on track switch even when paused stays false across src reassignment, and tolerates localStorage read failure', async () => {
    localStorage.setItem(
      'customNoises',
      JSON.stringify([
        { id: 'noise-1', name: 'rain.mp3', path: 'E:\\Audio\\rain.mp3', isCustom: true },
        { id: 'noise-2', name: 'wind.mp3', path: 'E:\\Audio\\wind.mp3', isCustom: true },
      ]),
    );

    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 50,
      onError: vi.fn(),
      onImportFeedback: vi.fn(),
    }));

    await waitFor(() => {
      expect(result.current.noises).toHaveLength(2);
    });

    const assignedSrc: string[] = [];
    const stickyAudio = {
      currentTime: 0,
      loop: false,
      paused: true,
      volume: 1,
      muted: false,
      error: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      pause: vi.fn(() => {
        stickyAudio.paused = true;
      }),
      play: vi.fn(async () => {
        stickyAudio.paused = false;
      }),
      removeAttribute: vi.fn(),
      load: vi.fn(),
      get src() {
        return assignedSrc.at(-1) ?? '';
      },
      set src(value: string) {
        assignedSrc.push(value);
        // 故意不重置 paused，模拟 src 切换后 paused 尚未同步翻转的宿主实现
      },
    };

    act(() => {
      result.current.audioRef.current = stickyAudio as unknown as HTMLAudioElement;
      result.current.playNoise('noise-1');
    });
    await waitFor(() => {
      expect(stickyAudio.play).toHaveBeenCalledTimes(1);
    });
    expect(stickyAudio.paused).toBe(false);

    act(() => {
      result.current.playNoise('noise-2');
    });
    await waitFor(() => {
      expect(stickyAudio.play).toHaveBeenCalledTimes(2);
    });
    expect(assignedSrc).toHaveLength(2);

    // localStorage.getItem 抛错时不崩溃
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    try {
      const { result: isolated } = renderHook(() => useFocusTimerMedia({
        initialVolume: 40,
        onError: vi.fn(),
        onImportFeedback: vi.fn(),
      }));
      expect(isolated.current.volume).toBe(40);
    } finally {
      getItemSpy.mockRestore();
    }
  });
});
