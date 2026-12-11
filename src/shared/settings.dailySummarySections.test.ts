import { describe, expect, it } from 'vitest';
import {
  mergeSettingsWithBase,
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

  it('merges partial daily summary section visibility updates', () => {
    const before = normalizeSettings({}).settings;
    const after = mergeSettingsWithBase(before, {
      dailySummary: {
        sections: {
          focus: false,
        },
      },
    });

    expect(after.dailySummary.sections.focus).toBe(false);
    expect(after.dailySummary.sections.sleep).toBe(true);
    expect(after.dailySummary.sections.tomorrowTasks).toBe(true);
  });

  it('allows resetting daily summary section visibility back to true', () => {
    const before = normalizeSettings({
      dailySummary: {
        sections: {
          focus: false,
        },
      },
    }).settings;

    const afterReset = mergeSettingsWithBase(before, {
      dailySummary: {
        sections: {
          focus: true,
        },
      },
    });

    expect(afterReset.dailySummary.sections.focus).toBe(true);
  });
});
