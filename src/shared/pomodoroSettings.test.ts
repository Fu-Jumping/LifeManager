import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POMODORO_SETTINGS,
  normalizePomodoroSettings,
} from './pomodoroSettings';
import {
  mergeSettings,
  normalizeSettings,
} from './settings';

describe('pomodoro settings normalization', () => {
  it('clamps invalid values and fills missing fields with defaults', () => {
    expect(normalizePomodoroSettings(undefined)).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalizePomodoroSettings('invalid')).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalizePomodoroSettings({
      enabled: false,
      rounds: 99,
      shortBreakMinutes: -3,
      longBreakMinutes: 999,
      sets: -1,
      autoStartNext: 'yes',
    })).toEqual({
      enabled: false,
      rounds: 12,
      shortBreakMinutes: 1,
      longBreakMinutes: 60,
      sets: 0,
      autoStartNext: true,
    });
  });

  it('keeps zero as a valid long-break and unlimited-sets value', () => {
    expect(normalizePomodoroSettings({ longBreakMinutes: 0, sets: 0 })).toMatchObject({
      longBreakMinutes: 0,
      sets: 0,
    });
  });

  it('normalizes focus.pomodoro with defaults under userSettings', () => {
    const normalized = normalizeSettings({});
    expect(normalized.settings.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalized.userSettings.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalized.deviceSettings).not.toHaveProperty('pomodoro');
  });

  it('merges partial patches and normalizes them', () => {
    const merged = mergeSettings({ focus: { pomodoro: { rounds: 99, sets: 2 } } });
    expect(merged.focus.pomodoro).toEqual({
      ...DEFAULT_POMODORO_SETTINGS,
      rounds: 12,
      sets: 2,
    });
  });
});
