import { describe, expect, it } from 'vitest';
import {
  USER_SETTINGS_PATHS,
  applyUserSettingsPathMetadata,
  normalizeSettings,
} from './settings';

describe('daily summary section settings', () => {
  it('fills missing daily summary section visibility with enabled defaults', () => {
    const normalized = normalizeSettings({
      general: {
        username: 'Sky',
      },
    });

    expect(normalized.settings.dailySummary.sections).toEqual({
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });
    expect(normalized.userSettings.dailySummary.sections).toEqual({
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    });
  });

  it('tracks daily summary section changes as independent user settings paths', () => {
    const before = normalizeSettings({}).settings;
    const after = applyUserSettingsPathMetadata(
      before,
      {
        dailySummary: {
          sections: {
            focus: false,
          },
        },
      },
      '2026-04-13T09:00:00.000Z',
    );

    expect(USER_SETTINGS_PATHS).toContain('dailySummary.sections.focus');
    expect(USER_SETTINGS_PATHS).toContain('dailySummary.sections.tomorrowTasks');
    expect(after.dailySummary.sections.focus).toBe(false);
    expect(
      after.syncMetadata?.userSettingsPathUpdatedAt?.['dailySummary.sections.focus'],
    ).toBe('2026-04-13T09:00:00.000Z');
    expect(
      after.syncMetadata?.userSettingsPathUpdatedAt?.['dailySummary.sections.sleep'],
    ).toBeNull();
    expect(
      after.syncMetadata?.userSettingsPathOperations?.['dailySummary.sections.focus'],
    ).toBe('upsert');
    expect(
      after.syncMetadata?.userSettingsPathOperations?.['dailySummary.sections.sleep'],
    ).toBeNull();
  });

  it('marks a reset to the default daily summary section visibility as delete', () => {
    const before = normalizeSettings({
      dailySummary: {
        sections: {
          focus: false,
        },
      },
      syncMetadata: {
        userSettingsPathUpdatedAt: {
          'dailySummary.sections.focus': '2026-04-13T08:30:00.000Z',
        },
        userSettingsPathOperations: {
          'dailySummary.sections.focus': 'upsert',
        },
      },
    }).settings;

    const afterReset = applyUserSettingsPathMetadata(
      before,
      {
        dailySummary: {
          sections: {
            focus: true,
          },
        },
      },
      '2026-04-13T09:30:00.000Z',
    );

    expect(afterReset.dailySummary.sections.focus).toBe(true);
    expect(
      afterReset.syncMetadata?.userSettingsPathUpdatedAt?.['dailySummary.sections.focus'],
    ).toBe('2026-04-13T09:30:00.000Z');
    expect(
      afterReset.syncMetadata?.userSettingsPathOperations?.['dailySummary.sections.focus'],
    ).toBe('delete');
  });
});
