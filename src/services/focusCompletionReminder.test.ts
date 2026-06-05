import { describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '../types';
import { createFocusSessionSnapshot } from '../test/focusSession.test-utils';
import { notifyFocusSessionCompleted } from './focusCompletionReminder';

const createSettings = (overrides: Partial<AppSettings['focus']['sounds']> = {}): AppSettings => ({
  focus: {
    sounds: {
      enabled: true,
      volume: 30,
      ...overrides,
    },
  },
} as AppSettings);

describe('focus completion reminder', () => {
  it('plays the existing focus completion sound and shows a light success toast', async () => {
    const audio = {
      volume: 0,
      play: vi.fn(async () => undefined),
    };
    const createAudio = vi.fn(() => audio);
    const showToast = vi.fn();

    await notifyFocusSessionCompleted(createFocusSessionSnapshot({
      status: 'completed',
      lastEvent: 'completed',
    }), {
      readSettings: async () => createSettings(),
      createAudio,
      showToast,
    });

    expect(createAudio).toHaveBeenCalledWith(expect.stringContaining('sounds/end.wav'));
    expect(audio.volume).toBe(0.3);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith({
      type: 'success',
      content: '本次专注已完成',
      duration: 2,
    });
  });

  it('keeps the completion toast when focus sounds are disabled', async () => {
    const createAudio = vi.fn();
    const showToast = vi.fn();

    await notifyFocusSessionCompleted(createFocusSessionSnapshot({
      status: 'completed',
      lastEvent: 'completed',
    }), {
      readSettings: async () => createSettings({ enabled: false }),
      createAudio,
      showToast,
    });

    expect(createAudio).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success',
      content: '本次专注已完成',
    }));
  });
});
