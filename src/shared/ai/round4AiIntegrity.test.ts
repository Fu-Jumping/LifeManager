import { describe, expect, it } from 'vitest';
import { compareChatMessageCreatedAsc } from './chatCollections';
import { mergeSettingsWithBase, DEFAULT_SETTINGS } from '../settings';
import { truncateUtf16Safe } from '../textTruncate';

describe('Round 4 Slice B — AI integrity, settings & UTF-16 safety', () => {
  it('A-04: sorts user before assistant when createdAt ties even if assistant id sorts earlier', () => {
    const ordered = [
      { id: '000-assistant', role: 'assistant' as const, createdAt: '2026-12-20T10:00:00.000Z' },
      { id: 'zzz-user', role: 'user' as const, createdAt: '2026-12-20T10:00:00.000Z' },
    ].sort(compareChatMessageCreatedAsc);
    expect(ordered.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('A-10: omits explicit undefined keys, preserves valid base dayStartHour, and allows null clearing of lastValidation', () => {
    const base = mergeSettingsWithBase(DEFAULT_SETTINGS, {
      schedule: { dayStartHour: 4 },
      focus: { sounds: { enabled: false, volume: 65 } },
      ai: {
        lastValidatedAt: '2026-12-20T00:00:00.000Z',
        lastValidation: null,
      },
    });
    const next = mergeSettingsWithBase(base, {
      schedule: { dayStartHour: Number.NaN },
      focus: { sounds: { enabled: undefined, volume: undefined } },
      ai: {
        lastValidatedAt: null,
        lastValidation: null,
        enableStreaming: 'invalid' as unknown as boolean,
      },
    });

    expect(next.schedule.dayStartHour).toBe(4);
    expect(next.focus.sounds.enabled).toBe(false);
    expect(next.focus.sounds.volume).toBe(65);
    expect(next.ai.lastValidatedAt).toBeNull();
    expect(next.ai.lastValidation).toBeNull();
    expect(typeof next.ai.enableStreaming).toBe('boolean');
  });

  it('A-12: truncateUtf16Safe never splits a surrogate pair', () => {
    const sample = 'ab🎉cd'; // indices: a=0, b=1, high=2, low=3, c=4, d=5
    expect(truncateUtf16Safe(sample, 3)).toBe('ab');
    expect(truncateUtf16Safe(sample, 4)).toBe('ab🎉');
    expect(truncateUtf16Safe(sample, 5)).toBe('ab🎉c');
  });
});
