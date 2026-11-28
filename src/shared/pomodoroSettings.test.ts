import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POMODORO_SETTINGS,
  normalizePomodoroSettings,
} from './pomodoroSettings';
import {
  USER_SETTINGS_PATHS,
  applyUserSettingsPathMetadata,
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

  it('registers focus.pomodoro as one syncable user settings path', () => {
    expect(USER_SETTINGS_PATHS).toContain('focus.pomodoro');

    const normalized = normalizeSettings({});
    expect(normalized.settings.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalized.userSettings.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(normalized.deviceSettings).not.toHaveProperty('pomodoro');
    expect(
      normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['focus.pomodoro'],
    ).toBeNull();
  });

  it('merges partial patches and normalizes them before they reach sync metadata', () => {
    const merged = mergeSettings({ focus: { pomodoro: { rounds: 99, sets: 2 } } });
    expect(merged.focus.pomodoro).toEqual({
      ...DEFAULT_POMODORO_SETTINGS,
      rounds: 12,
      sets: 2,
    });
  });

  it('tracks focus.pomodoro changes as path-level upsert and reset as delete', () => {
    const before = normalizeSettings({}).settings;
    const changed = applyUserSettingsPathMetadata(before, {
      focus: { pomodoro: { rounds: 2, sets: 3 } },
    }, '2026-11-04T01:00:00.000Z');

    expect(changed.focus.pomodoro).toMatchObject({ rounds: 2, sets: 3 });
    expect(changed.syncMetadata?.userSettingsPathUpdatedAt['focus.pomodoro'])
      .toBe('2026-11-04T01:00:00.000Z');
    expect(changed.syncMetadata?.userSettingsPathOperations['focus.pomodoro'])
      .toBe('upsert');
    expect(changed.syncMetadata?.userSettingsPathUpdatedAt['focus.defaultDuration'])
      .toBeNull();

    const reset = applyUserSettingsPathMetadata(changed, {
      focus: { pomodoro: { ...DEFAULT_POMODORO_SETTINGS } },
    }, '2026-11-04T02:00:00.000Z');

    expect(reset.syncMetadata?.userSettingsPathOperations['focus.pomodoro'])
      .toBe('delete');
  });
});
