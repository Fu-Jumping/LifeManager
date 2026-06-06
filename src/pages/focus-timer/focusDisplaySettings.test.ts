import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { createFocusSessionSnapshot } from '../../test/focusSession.test-utils';
import {
  buildFocusTimeDisplay,
  formatFocusClockTime,
  normalizeFocusDisplaySettings,
  normalizeLegacyFocusDisplaySettings,
} from './focusDisplaySettings';

describe('focus display settings', () => {
  it('normalizes default display settings', () => {
    expect(normalizeFocusDisplaySettings({})).toEqual({
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    });
  });

  it('migrates legacy localStorage display settings to hour cycle and seconds', () => {
    expect(normalizeLegacyFocusDisplaySettings({
      clockMode: 'both',
      clockFormat: 'HH:mm:ss',
      fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
    })).toMatchObject({
      clockMode: 'both',
      clockHourCycle: '24h',
      showClockSeconds: true,
      fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
      timeSize: 'normal',
    });

    expect(normalizeLegacyFocusDisplaySettings({ clockFormat: 'hh:mm A' })).toMatchObject({
      clockHourCycle: '12h',
      showClockSeconds: false,
    });
  });

  it('formats real clock by hour cycle and seconds', () => {
    const now = dayjs('2026-06-06T14:05:09');

    expect(formatFocusClockTime(now, { clockHourCycle: '24h', showClockSeconds: false })).toBe('14:05');
    expect(formatFocusClockTime(now, { clockHourCycle: '24h', showClockSeconds: true })).toBe('14:05:09');
    expect(formatFocusClockTime(now, { clockHourCycle: '12h', showClockSeconds: false })).toBe('02:05 PM');
    expect(formatFocusClockTime(now, { clockHourCycle: '12h', showClockSeconds: true })).toBe('02:05:09 PM');
  });

  it('builds timer, clock, and both display states without changing the session timer format', () => {
    const snapshot = createFocusSessionSnapshot({
      status: 'running',
      displayTime: '05:09',
      statusLabel: '专注中',
      modeStatusLabel: '自定义倒计时 · 专注中',
    });
    const now = dayjs('2026-06-06T14:05:09');

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '05:09', secondaryText: null });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'clock',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '14:05', secondaryText: null });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'both',
      clockHourCycle: '24h',
      showClockSeconds: true,
      fontFamily: 'x',
      timeSize: 'normal',
    }, now)).toMatchObject({ primaryText: '05:09', secondaryText: '14:05:09' });
  });

  it('prioritizes completed focus duration over clock-only mode', () => {
    const snapshot = createFocusSessionSnapshot({
      status: 'completed',
      displayTime: '25:00',
      statusLabel: '已完成',
      modeStatusLabel: '番茄钟 · 已完成',
    });

    expect(buildFocusTimeDisplay(snapshot, {
      clockMode: 'clock',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'x',
      timeSize: 'normal',
    }, dayjs('2026-06-06T14:05:09'))).toMatchObject({
      primaryText: '25:00',
      secondaryText: null,
      statusText: '已完成',
    });
  });
});
