import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { clampAudioVolume } from '../../utils/audioVolume';
import { notifyFocusSessionCompleted } from '../../services/focusCompletionReminder';
import { useFocusTimerMedia } from './useFocusTimerMedia';

describe('Round 4 Slice D — Audio Volume, Media Retry & Completion Reminder', () => {
  it('F-11: clampAudioVolume guards NaN/Infinity and clamps to [0, 1]', () => {
    expect(clampAudioVolume(Number.NaN, 50)).toBe(0.5);
    expect(clampAudioVolume(Number.POSITIVE_INFINITY, 30)).toBe(0.3);
    expect(clampAudioVolume(undefined, 80)).toBe(0.8);
    expect(clampAudioVolume(-10)).toBe(0);
    expect(clampAudioVolume(150)).toBe(1);
    expect(clampAudioVolume(25)).toBe(0.25);
  });

  it('F-12: useFocusTimerMedia handles audio error event and resets playback state without sticking', async () => {
    localStorage.clear();
    localStorage.setItem('customNoises', JSON.stringify([
      { id: 'n-1', name: '雨声.mp3', path: 'lifemanager-file://media?path=rain.mp3', isCustom: true },
    ]));
    const onError = vi.fn();
    const audioEl = document.createElement('audio');
    const playMock = vi.spyOn(audioEl, 'play').mockResolvedValue(undefined);
    vi.spyOn(audioEl, 'pause').mockImplementation(() => undefined);

    const { result } = renderHook(() => useFocusTimerMedia({
      initialVolume: 40,
      onError,
      onImportFeedback: vi.fn(),
    }));
    act(() => {
      result.current.audioRef.current = audioEl;
      result.current.setVolume(Number.NaN);
    });
    await waitFor(() => {
      expect(result.current.noises).toHaveLength(1);
    });
    expect(audioEl.volume).toBe(0.5);

    act(() => {
      result.current.playNoise('n-1');
    });
    await waitFor(() => {
      expect(playMock).toHaveBeenCalled();
    });
    act(() => {
      audioEl.dispatchEvent(new Event('error'));
    });
    expect(result.current.isPlayingNoise).toBe(false);
    expect(onError).toHaveBeenCalled();
  });

  it('F-16: notifyFocusSessionCompleted still shows toast when readSettings rejects', async () => {
    const showToast = vi.fn();
    await expect(notifyFocusSessionCompleted({
      status: 'completed',
      mode: 'pomodoro',
      customMinutes: 25,
      selection: null,
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      initialTimeSeconds: 1500,
      elapsedMs: 1500_000,
      startedAtMs: 1,
      startedDate: '2026-12-20',
      startedTime: '10:00',
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
      progressPercent: 100,
      completedAtMs: 1500_001,
      lastEvent: 'completed',
      cycle: null,
    }, {
      readSettings: vi.fn().mockRejectedValue(new Error('DB read error')),
      showToast,
    })).resolves.toBeUndefined();

    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success',
      content: '本次专注已完成',
    }));
  });
});
