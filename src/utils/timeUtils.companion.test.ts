import { describe, expect, it } from 'vitest';
import { getGreetingMessage } from './timeUtils';
import { mergeSettings } from '../shared/settings';
import type { AppSettings } from '../types';

const baseSettings = mergeSettings();

const buildSettings = (overrides: {
  general?: Partial<AppSettings['general']>;
  companion?: Partial<AppSettings['companion']>;
  schedule?: Partial<AppSettings['schedule']>;
  focus?: Partial<AppSettings['focus']>;
  notifications?: Partial<AppSettings['notifications']>;
  interface?: Partial<AppSettings['interface']>;
  diet?: Partial<AppSettings['diet']>;
} = {}): AppSettings => ({
  ...baseSettings,
  general: {
    ...baseSettings.general,
    username: '小满',
    theme: 'auto',
    signature: 'to be better',
    ...overrides.general,
  },
  companion: {
    ...baseSettings.companion,
    useCustomName: false,
    customName: '',
    tone: 'gentle',
    nameUsage: 'balanced',
    lateNightCare: true,
    focusCare: true,
    ...overrides.companion,
  },
  schedule: {
    ...baseSettings.schedule,
    startHour: 7,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 4,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
    ...overrides.schedule,
  },
  focus: {
    ...baseSettings.focus,
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: {
      enabled: true,
      volume: 50,
    },
    ...overrides.focus,
  },
  notifications: {
    ...baseSettings.notifications,
    dailySummary: {
      enabled: true,
      time: '21:00',
    },
    focusReminder: {
      enabled: true,
      interval: 120,
    },
    ...overrides.notifications,
  },
  interface: {
    ...baseSettings.interface,
    showSplashScreen: true,
    buttonSfxEnabled: true,
    ...overrides.interface,
  },
  diet: {
    ...baseSettings.diet,
    dailyWaterGoal: 2000,
    ...overrides.diet,
  },
});

describe('getGreetingMessage companion mode', () => {
  it('uses the custom companion name when configured', () => {
    const result = getGreetingMessage('小满', buildSettings({
      companion: {
        useCustomName: true,
        customName: '阿满',
        tone: 'gentle',
        nameUsage: 'always',
        lateNightCare: true,
        focusCare: true,
      },
    }), {
      now: new Date('2026-03-20T08:30:00'),
      plannedCount: 2,
      focusMinutes: 0,
    });

    expect(result.greeting).toContain('阿满');
    expect(result.scene).toBe('day_open');
    expect(result.iconName).toBe('companion-day-open');
    expect(result.supportingText).toBeTruthy();
  });

  it('picks a late-night caring scene when enabled', () => {
    const result = getGreetingMessage('小满', buildSettings(), {
      now: new Date('2026-03-20T23:40:00'),
      plannedCount: 5,
      focusMinutes: 90,
    });

    expect(result.scene).toBe('late_night');
    expect(result.iconName).toBe('companion-late-night');
    expect(result.greeting).toMatch(/夜|很晚|休息|明天再续|钟点不早/);
  });

  it('reduces explicit naming when name usage is minimal', () => {
    const result = getGreetingMessage('小满', buildSettings({
      companion: {
        useCustomName: false,
        tone: 'calm',
        nameUsage: 'minimal',
        lateNightCare: true,
        focusCare: true,
      },
    }), {
      now: new Date('2026-03-20T19:20:00'),
      plannedCount: 1,
      focusMinutes: 20,
    });

    expect(result.greeting).not.toContain('小满');
    expect(result.scene).toBe('evening_wrap');
  });

  it('avoids AI-sounding phrases in the generated copy', () => {
    const banned = ['接住', '陪伴', '松弛感', '情绪价值', '内耗', '疗愈'];
    const contexts = [
      { now: new Date('2026-03-20T08:30:00'), plannedCount: 2, focusMinutes: 0 },
      { now: new Date('2026-03-21T10:00:00'), plannedCount: 5, focusMinutes: 0 },
      { now: new Date('2026-03-22T14:00:00'), plannedCount: 0, focusMinutes: 0 },
      { now: new Date('2026-03-23T16:20:00'), plannedCount: 2, focusMinutes: 90 },
      { now: new Date('2026-03-24T19:20:00'), plannedCount: 1, focusMinutes: 20 },
      { now: new Date('2026-03-25T23:40:00'), plannedCount: 3, focusMinutes: 60 },
    ];

    const outputs = contexts.flatMap((context) => {
      const result = getGreetingMessage('小满', buildSettings(), context);
      return [result.greeting, result.supportingText];
    });

    outputs.forEach((line) => {
      banned.forEach((word) => {
        expect(line).not.toContain(word);
      });
    });
  });

  it('offers more varied diary-style lines across different days', () => {
    const outputs = new Set<string>();
    const contexts = [
      { plannedCount: 2, focusMinutes: 0, hour: 8 },
      { plannedCount: 5, focusMinutes: 0, hour: 10 },
      { plannedCount: 0, focusMinutes: 0, hour: 14 },
      { plannedCount: 2, focusMinutes: 90, hour: 16 },
      { plannedCount: 1, focusMinutes: 20, hour: 19 },
      { plannedCount: 3, focusMinutes: 60, hour: 23 },
    ];

    for (let day = 20; day < 30; day += 1) {
      contexts.forEach((context) => {
        const result = getGreetingMessage('小满', buildSettings(), {
          now: new Date(`2026-03-${day}T${String(context.hour).padStart(2, '0')}:20:00`),
          plannedCount: context.plannedCount,
          focusMinutes: context.focusMinutes,
        });
        outputs.add(result.greeting);
        outputs.add(result.supportingText);
      });
    }

    expect(outputs.size).toBeGreaterThanOrEqual(24);
  });

  it('keeps enough diary-style variation across all tones', () => {
    const contexts = [
      { plannedCount: 2, focusMinutes: 0, hour: 8 },
      { plannedCount: 5, focusMinutes: 0, hour: 10 },
      { plannedCount: 0, focusMinutes: 0, hour: 14 },
      { plannedCount: 2, focusMinutes: 90, hour: 16 },
      { plannedCount: 1, focusMinutes: 20, hour: 19 },
      { plannedCount: 3, focusMinutes: 60, hour: 23 },
    ];

    const minimumByTone = {
      gentle: 60,
      calm: 60,
      light: 60,
    } as const;

    (Object.keys(minimumByTone) as Array<keyof typeof minimumByTone>).forEach((tone) => {
      const outputs = new Set<string>();

      for (let day = 20; day < 30; day += 1) {
        contexts.forEach((context) => {
          const result = getGreetingMessage('小满', buildSettings({
            companion: {
              tone,
            },
          }), {
            now: new Date(`2026-03-${day}T${String(context.hour).padStart(2, '0')}:20:00`),
            plannedCount: context.plannedCount,
            focusMinutes: context.focusMinutes,
          });
          outputs.add(result.greeting);
          outputs.add(result.supportingText);
        });
      }

      expect(outputs.size).toBeGreaterThanOrEqual(minimumByTone[tone]);
    });
  });

  it('uses afternoon_steady in the afternoon and aligns early-morning boundaries with dayStartHour', () => {
    const afternoon = getGreetingMessage('小满', buildSettings({ schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' } }), {
      now: new Date('2026-03-20T15:00:00'),
      plannedCount: 2,
      focusMinutes: 0,
    });
    expect(afternoon.scene).toBe('afternoon_steady');
    expect(afternoon.greeting).not.toContain('早上好');

    const earlyNoLateCare = getGreetingMessage('小满', buildSettings({
      companion: {
        useCustomName: false,
        customName: '',
        tone: 'gentle',
        nameUsage: 'balanced',
        lateNightCare: false,
        focusCare: true,
      },
      schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    }), {
      now: new Date('2026-03-20T03:00:00'),
      plannedCount: 2,
      focusMinutes: 0,
    });
    expect(earlyNoLateCare.scene).not.toBe('day_open');
    expect(earlyNoLateCare.greeting).not.toContain('早上好');

    const afterDayStart5 = getGreetingMessage('小满', buildSettings({
      schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 5, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    }), {
      now: new Date('2026-03-20T05:30:00'),
      plannedCount: 2,
      focusMinutes: 0,
    });
    expect(afterDayStart5.scene).toBe('day_open');

    const beforeDayStart8 = getGreetingMessage('小满', buildSettings({
      schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 8, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    }), {
      now: new Date('2026-03-20T07:00:00'),
      plannedCount: 2,
      focusMinutes: 0,
    });
    expect(beforeDayStart8.scene).toBe('late_night');
  });
});
