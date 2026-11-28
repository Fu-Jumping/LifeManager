// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mergeSettings } from '../shared/settings';
import { DEFAULT_POMODORO_SETTINGS } from '../shared/pomodoroSettings';
import type { DBData } from '../types';
import type { SyncRecordEnvelope } from '../types/sync';
import { applySyncRecordsToSnapshot } from './syncApply';

const createSnapshot = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings({}),
});

const buildEnvelope = (
  operation: 'upsert' | 'delete',
  value: unknown,
  updatedAt: string,
): SyncRecordEnvelope => ({
  domain: 'userSettings',
  recordId: 'focus.pomodoro',
  operation,
  payload: operation === 'delete' ? null : { value },
  updatedAt,
  deviceId: 'device-remote',
  idempotencyKey: `remote-pomodoro-${operation}-${updatedAt}`,
}) as SyncRecordEnvelope;

describe('syncApply focus.pomodoro path', () => {
  it('applies an incoming upsert and normalizes remote values', () => {
    const result = applySyncRecordsToSnapshot(createSnapshot(), [
      buildEnvelope('upsert', {
        ...DEFAULT_POMODORO_SETTINGS,
        rounds: 6,
        shortBreakMinutes: 999,
        sets: 0,
      }, '2026-11-04T10:00:00.000Z'),
    ]);

    expect(result.appliedCount).toBe(1);
    expect(result.snapshot.settings?.focus.pomodoro).toMatchObject({
      rounds: 6,
      shortBreakMinutes: 60,
      sets: 0,
    });
    expect(
      result.snapshot.settings?.syncMetadata?.userSettingsPathUpdatedAt['focus.pomodoro'],
    ).toBe('2026-11-04T10:00:00.000Z');
    expect(
      result.snapshot.settings?.syncMetadata?.userSettingsPathOperations['focus.pomodoro'],
    ).toBe('upsert');
  });

  it('restores defaults when a newer delete envelope arrives', () => {
    const snapshot = createSnapshot();
    const upserted = applySyncRecordsToSnapshot(snapshot, [
      buildEnvelope('upsert', { ...DEFAULT_POMODORO_SETTINGS, rounds: 8 }, '2026-11-04T10:00:00.000Z'),
    ]).snapshot;

    const deleted = applySyncRecordsToSnapshot(upserted, [
      buildEnvelope('delete', null, '2026-11-04T11:00:00.000Z'),
    ]);

    expect(deleted.appliedCount).toBe(1);
    expect(deleted.snapshot.settings?.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
    expect(
      deleted.snapshot.settings?.syncMetadata?.userSettingsPathOperations['focus.pomodoro'],
    ).toBe('delete');
  });

  it('rejects an unknown settings path without touching pomodoro config', () => {
    const result = applySyncRecordsToSnapshot(createSnapshot(), [{
      ...buildEnvelope('upsert', { rounds: 2 }, '2026-11-04T10:00:00.000Z'),
      recordId: 'focus.pomodoro.unknown',
    } as SyncRecordEnvelope]);

    expect(result.appliedCount).toBe(0);
    expect(result.snapshot.settings?.focus.pomodoro).toEqual(DEFAULT_POMODORO_SETTINGS);
  });
});
