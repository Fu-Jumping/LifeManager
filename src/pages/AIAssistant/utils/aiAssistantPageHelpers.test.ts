import { describe, expect, it } from 'vitest';
import { createFailedChatTurn, getCircadianWelcomeKey } from './aiAssistantPageHelpers';

describe('aiAssistantPageHelpers — getCircadianWelcomeKey (TM-84)', () => {
  it('uses logical date and weekday for early morning hours when dayStartHour is provided', () => {
    // 2026-12-26 周六 02:00 -> dayStartHour=0 为周六(1)，dayStartHour=4 仍为周五(0)
    const satEarly = new Date(2026, 11, 26, 2, 0, 0);
    expect(getCircadianWelcomeKey(satEarly)).toBe('2026-12-26-1-night');
    expect(getCircadianWelcomeKey(satEarly, 4)).toBe('2026-12-25-0-night');

    // 2026-12-28 周一 02:00 -> dayStartHour=0 为周一(0)，dayStartHour=4 仍为周日(1)
    const monEarly = new Date(2026, 11, 28, 2, 0, 0);
    expect(getCircadianWelcomeKey(monEarly)).toBe('2026-12-28-0-night');
    expect(getCircadianWelcomeKey(monEarly, 4)).toBe('2026-12-27-1-night');

    // 2026-12-26 周六 05:00 -> 已过 dayStartHour=4，切入周六晨间
    const satMorning = new Date(2026, 11, 26, 5, 0, 0);
    expect(getCircadianWelcomeKey(satMorning, 4)).toBe('2026-12-26-1-morning');
  });

  it('preserves canonical userMessageId and userCreatedAt in createFailedChatTurn during retry failure', () => {
    const failed = createFailedChatTurn(
      'sess-retry-1',
      '重试问题',
      '网络超时',
      'msg-assistant-orig',
      'msg-user-original',
      '2026-12-26T08:00:00.000Z',
    );
    expect(failed.userMessage.id).toBe('msg-user-original');
    expect(failed.userMessage.createdAt).toBe('2026-12-26T08:00:00.000Z');
    expect(failed.assistantMessage.id).toBe('msg-assistant-orig');
    expect(failed.assistantMessage.errorMessage).toBe('网络超时');
    expect(failed.assistantMessage.status).toBe('failed');
  });
});
