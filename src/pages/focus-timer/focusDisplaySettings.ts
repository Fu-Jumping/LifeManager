import type { Dayjs } from 'dayjs';
import type { FocusSessionSnapshot } from '../../shared/focusSessionTypes';
import { DEFAULT_FOCUS_DISPLAY_SETTINGS } from '../../shared/settings';
import { formatClockTimeByHourCycle } from '../../utils/dateFormatting';
import type {
  FocusClockDisplayMode,
  FocusClockHourCycle,
  FocusDisplaySettings,
  FocusTimeSize,
} from '../../types';

export interface FocusTimeDisplayState {
  primaryText: string;
  secondaryText: string | null;
  statusText: FocusSessionSnapshot['statusLabel'];
  modeStatusText: string;
  clockText: string;
  clockMode: FocusClockDisplayMode;
  clockHourCycle?: FocusClockHourCycle;
  fontFamily: string;
  timeSize: FocusTimeSize;
}

export type FocusTimeDisplaySource = Pick<
  FocusSessionSnapshot,
  'status' | 'displayTime' | 'statusLabel' | 'modeStatusLabel'
>;

type LegacyFocusDisplaySettings = Partial<FocusDisplaySettings> & {
  clockFormat?: unknown;
};

type FocusClockFormatOptions = Pick<
  FocusDisplaySettings,
  'clockHourCycle' | 'showClockSeconds'
>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeClockMode = (value: unknown): FocusClockDisplayMode =>
  value === 'clock' || value === 'both' || value === 'timer'
    ? value
    : DEFAULT_FOCUS_DISPLAY_SETTINGS.clockMode;

const normalizeClockHourCycle = (value: unknown): FocusClockHourCycle =>
  value === '12h' || value === '24h'
    ? value
    : DEFAULT_FOCUS_DISPLAY_SETTINGS.clockHourCycle;

const normalizeTimeSize = (value: unknown): FocusTimeSize =>
  value === 'compact' || value === 'large' || value === 'normal'
    ? value
    : DEFAULT_FOCUS_DISPLAY_SETTINGS.timeSize;

const normalizeFontFamily = (value: unknown): string =>
  typeof value === 'string' && value.trim()
    ? value
    : DEFAULT_FOCUS_DISPLAY_SETTINGS.fontFamily;

const normalizeShowClockSeconds = (value: unknown): boolean =>
  typeof value === 'boolean'
    ? value
    : DEFAULT_FOCUS_DISPLAY_SETTINGS.showClockSeconds;

const migrateLegacyClockFormat = (
  clockFormat: unknown,
): FocusClockFormatOptions => {
  switch (clockFormat) {
    case 'HH:mm:ss':
      return { clockHourCycle: '24h', showClockSeconds: true };
    case 'HH:mm':
      return { clockHourCycle: '24h', showClockSeconds: false };
    case 'hh:mm:ss A':
      return { clockHourCycle: '12h', showClockSeconds: true };
    case 'hh:mm A':
      return { clockHourCycle: '12h', showClockSeconds: false };
    default:
      return {
        clockHourCycle: DEFAULT_FOCUS_DISPLAY_SETTINGS.clockHourCycle,
        showClockSeconds: DEFAULT_FOCUS_DISPLAY_SETTINGS.showClockSeconds,
      };
  }
};

export const resolveFocusTimeFont = (fontFamily: string): 'mono' | 'sans' | 'serif' => {
  if (/mono/i.test(fontFamily)) return 'mono';
  if (/sans-serif|inter|helvetica|arial/i.test(fontFamily)) return 'sans';
  if (/serif/i.test(fontFamily)) return 'serif';
  return 'sans';
};

export const normalizeFocusDisplaySettings = (
  value: unknown,
): FocusDisplaySettings => {
  if (!isRecord(value)) {
    return { ...DEFAULT_FOCUS_DISPLAY_SETTINGS };
  }

  return {
    clockMode: normalizeClockMode(value.clockMode),
    clockHourCycle: normalizeClockHourCycle(value.clockHourCycle),
    showClockSeconds: normalizeShowClockSeconds(value.showClockSeconds),
    fontFamily: normalizeFontFamily(value.fontFamily),
    timeSize: normalizeTimeSize(value.timeSize),
  };
};

export const normalizeLegacyFocusDisplaySettings = (
  value: unknown,
): FocusDisplaySettings => {
  if (!isRecord(value)) {
    return { ...DEFAULT_FOCUS_DISPLAY_SETTINGS };
  }

  const legacyValue = value as LegacyFocusDisplaySettings;
  const migratedClock = migrateLegacyClockFormat(legacyValue.clockFormat);

  return normalizeFocusDisplaySettings({
    ...legacyValue,
    clockHourCycle: legacyValue.clockHourCycle ?? migratedClock.clockHourCycle,
    showClockSeconds:
      legacyValue.showClockSeconds ?? migratedClock.showClockSeconds,
  });
};

export const formatFocusClockTime = (
  now: Dayjs,
  options: FocusClockFormatOptions,
): string => {
  const hourCycle = normalizeClockHourCycle(options.clockHourCycle);
  const showSeconds = normalizeShowClockSeconds(options.showClockSeconds);
  return formatClockTimeByHourCycle(now, hourCycle, showSeconds);
};

export const buildFocusTimeDisplay = (
  snapshot: FocusTimeDisplaySource,
  settings: FocusDisplaySettings,
  now: Dayjs,
): FocusTimeDisplayState => {
  const normalizedSettings = normalizeFocusDisplaySettings(settings);
  const clockText = formatFocusClockTime(now, normalizedSettings);

  if (snapshot.status === 'completed') {
    return {
      primaryText: snapshot.displayTime,
      secondaryText: null,
      statusText: snapshot.statusLabel,
      modeStatusText: snapshot.modeStatusLabel,
      clockText,
      clockMode: normalizedSettings.clockMode,
      clockHourCycle: normalizedSettings.clockHourCycle,
      fontFamily: normalizedSettings.fontFamily,
      timeSize: normalizedSettings.timeSize,
    };
  }

  const primaryText =
    normalizedSettings.clockMode === 'clock'
      ? clockText
      : snapshot.displayTime;
  const secondaryText =
    normalizedSettings.clockMode === 'both'
      ? clockText
      : null;

  return {
    primaryText,
    secondaryText,
    statusText: snapshot.statusLabel,
    modeStatusText: snapshot.modeStatusLabel,
    clockText,
    clockMode: normalizedSettings.clockMode,
    clockHourCycle: normalizedSettings.clockHourCycle,
    fontFamily: normalizedSettings.fontFamily,
    timeSize: normalizedSettings.timeSize,
  };
};
