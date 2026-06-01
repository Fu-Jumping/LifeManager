import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusTimerMedia } from './useFocusTimerMedia';

const createFakeAudio = () => {
  const assignedSrc: string[] = [];
  const fakeAudio = {
    currentTime: 0,
    loop: false,
    paused: true,
    volume: 1,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    pause: vi.fn(() => {
      fakeAudio.paused = true;
    }),
    play: vi.fn(async () => {
      fakeAudio.paused = false;
    }),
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
    (window as typeof window & { electronAPI?: { authorizeMediaPaths: ReturnType<typeof vi.fn> } }).electronAPI = {
      authorizeMediaPaths: vi.fn(async () => []),
    };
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
});
