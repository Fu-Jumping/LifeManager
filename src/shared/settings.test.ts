import { describe, expect, it } from 'vitest';
import {
  applyUserSettingsPathMetadata,
  normalizeSettings,
} from './settings';

describe('shared settings sync metadata', () => {
  it('normalizes user/device settings split with a full path metadata envelope', () => {
    const normalized = normalizeSettings({
      general: {
        username: 'Sky',
        theme: 'light',
        exportPath: 'C:\\Exports',
      },
      sync: {
        serverBaseUrl: ' https://sync.example.com/api/ ',
      },
      focus: {
        defaultDuration: 45,
        allowManualEntry: false,
        sounds: {
          enabled: false,
          volume: 30,
        },
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T09:00:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    });

    expect(normalized.userSettings.general.username).toBe('Sky');
    expect(normalized.userSettings.focus.defaultDuration).toBe(45);
    expect(normalized.deviceSettings.general.exportPath).toBe('C:\\Exports');
    expect(normalized.deviceSettings.sync.serverBaseUrl).toBe(
      'https://sync.example.com/api',
    );
    expect(normalized.deviceSettings.focus.sounds.volume).toBe(30);
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['general.username']).toBe(
      '2026-03-23T09:00:00.000Z',
    );
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathUpdatedAt['focus.defaultDuration']).toBeNull();
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathOperations['general.username']).toBe(
      'upsert',
    );
    expect(normalized.userSettingsEnvelope.metadata.userSettingsPathOperations['focus.defaultDuration']).toBeNull();
  });

  it('updates metadata only for changed syncable user settings paths', () => {
    const before = normalizeSettings({
      general: {
        username: 'User',
        theme: 'auto',
        exportPath: 'C:\\Exports',
      },
    }).settings;

    const afterUserChange = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: 'Sky',
        },
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(afterUserChange.general.username).toBe('Sky');
    expect(afterUserChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T10:00:00.000Z',
    );
    expect(afterUserChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.theme']).toBeNull();
    expect(afterUserChange.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
    expect(afterUserChange.syncMetadata?.userSettingsPathOperations?.['general.theme']).toBeNull();

    const afterDeviceChange = applyUserSettingsPathMetadata(
      afterUserChange,
      {
        general: {
          exportPath: 'D:\\Exports',
        },
        sync: {
          serverBaseUrl: 'https://sync-2.example.com/api/',
        },
        interface: {
          closeAction: 'tray',
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterDeviceChange.general.exportPath).toBe('D:\\Exports');
    expect(afterDeviceChange.sync?.serverBaseUrl).toBe(
      'https://sync-2.example.com/api',
    );
    expect(afterDeviceChange.interface.closeAction).toBe('tray');
    expect(afterDeviceChange.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T10:00:00.000Z',
    );
    expect(afterDeviceChange.syncMetadata?.userSettingsPathUpdatedAt?.['notifications.dailySummary.time']).toBeNull();
    expect(afterDeviceChange.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
    expect(afterDeviceChange.syncMetadata?.userSettingsPathOperations?.['notifications.dailySummary.time']).toBeNull();
  });

  it('marks a previously deleted user settings path as an upsert after a local restore edit', () => {
    const before = normalizeSettings({
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T10:30:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'delete',
        },
      },
    }).settings;

    const afterRestore = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: 'Sky',
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterRestore.general.username).toBe('Sky');
    expect(afterRestore.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T11:00:00.000Z',
    );
    expect(afterRestore.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'upsert',
    );
  });

  it('marks a local reset to the default user settings value as a delete tombstone', () => {
    const before = normalizeSettings({
      general: {
        username: 'Sky',
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'general.username': '2026-03-23T10:30:00.000Z',
        },
        userSettingsPathOperations: {
          'general.username': 'upsert',
        },
      },
    }).settings;

    const afterReset = applyUserSettingsPathMetadata(
      before,
      {
        general: {
          username: 'User',
        },
      },
      '2026-03-23T11:00:00.000Z',
    );

    expect(afterReset.general.username).toBe('User');
    expect(afterReset.syncMetadata?.userSettingsPathUpdatedAt?.['general.username']).toBe(
      '2026-03-23T11:00:00.000Z',
    );
    expect(afterReset.syncMetadata?.userSettingsPathOperations?.['general.username']).toBe(
      'delete',
    );
  });
});
