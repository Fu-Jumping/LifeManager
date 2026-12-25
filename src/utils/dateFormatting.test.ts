import { describe, expect, it } from 'vitest';
import type { AppSettings } from '../types';
import { mergeSettings } from '../shared/settings';
import { formatClockTimeByHourCycle, formatMonthDay, formatTime } from './dateFormatting';

const baseSettings = mergeSettings();

const makeSettings = (schedule: Partial<AppSettings['schedule']>): AppSettings => ({
  ...baseSettings,
  general: { username: '测试', theme: 'emerald', signature: '' },
  schedule: {
    ...baseSettings.schedule,
    startHour: 7,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 0,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
    ...schedule,
  },
  focus: {
    ...baseSettings.focus,
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: { enabled: true, volume: 50 },
  },
  notifications: {
    dailySummary: { enabled: true, time: '21:00' },
    focusReminder: { enabled: true, interval: 120 },
  },
  interface: { ...baseSettings.interface, showSplashScreen: true, buttonSfxEnabled: true },
  diet: { dailyWaterGoal: 2000 },
});

describe('dateFormatting', () => {
  it('formats valid and invalid times strictly without locale drift', () => {
    const s12 = makeSettings({ timeFormat: '12h' });
    const s24 = makeSettings({ timeFormat: '24h' });

    expect(formatTime('abc', s12)).toBe('abc');
    expect(formatTime('25:00', s12)).toBe('25:00');
    expect(formatTime('00:00', s12)).toBe('12:00 AM');
    expect(formatTime('09:05', s12)).toBe('09:05 AM');
    expect(formatTime('9:05', s12)).toBe('09:05 AM');
    expect(formatTime('12:00', s12)).toBe('12:00 PM');
    expect(formatTime('14:05', s12)).toBe('02:05 PM');
    expect(formatTime('24:00', s12)).toBe('次日 12:00 AM');

    expect(formatTime('24:00', s24)).toBe('24:00');
    expect(formatTime('9:05', s24)).toBe('09:05');
    expect(formatTime('14:05', s24)).toBe('14:05');
  });

  it('formats clock Date objects uniformly with AM/PM in 12h mode', () => {
    const sample = new Date(2026, 2, 7, 14, 5, 9);
    expect(formatClockTimeByHourCycle(sample, '12h', false)).toBe('02:05 PM');
    expect(formatClockTimeByHourCycle(sample, '12h', true)).toBe('02:05:09 PM');
    expect(formatClockTimeByHourCycle(sample, '24h', false)).toBe('14:05');
    expect(formatClockTimeByHourCycle(sample, '24h', true)).toBe('14:05:09');
  });

  it('formats month/day properly across all dateFormat and separator combinations', () => {
    expect(formatMonthDay('2026-03-07', makeSettings({ dateFormat: 'YYYY-MM-DD', dateSeparator: '-' }))).toBe('03-07');
    expect(formatMonthDay('2026-03-07', makeSettings({ dateFormat: 'YYYY-MM-DD', dateSeparator: '/' }))).toBe('03/07');
    expect(formatMonthDay('2026-03-07', makeSettings({ dateFormat: 'MM/DD/YYYY', dateSeparator: '/' }))).toBe('03/07');
    expect(formatMonthDay('2026-03-07', makeSettings({ dateFormat: 'DD.MM.YYYY', dateSeparator: '.' }))).toBe('07.03');
    expect(formatMonthDay('2026-03-07', makeSettings({ dateFormat: 'YYYY年MM月DD日', dateSeparator: '-' }))).toBe('03月07日');
  });
});
