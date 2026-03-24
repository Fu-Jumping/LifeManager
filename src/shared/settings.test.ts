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
  });
});
