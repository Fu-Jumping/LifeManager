export const MAX_SAFE_PROGRESS_VALUE = 1_000_000_000;

export function timeUnitToMinutesFactor(unit?: string): number {
  if (unit === '小时') return 60;
  if (unit === '天') return 60 * 24;
  return 1;
}

export function isSafeProgressValue(value: number): boolean {
  return (
    typeof value === 'number'
    && Number.isFinite(value)
    && Math.abs(value) <= MAX_SAFE_PROGRESS_VALUE
  );
}

export function getMaxProgressInputValue(unit?: string, isTime = false): number {
  if (!isTime) return MAX_SAFE_PROGRESS_VALUE;
  const factor = timeUnitToMinutesFactor(unit);
  return Math.floor(MAX_SAFE_PROGRESS_VALUE / factor);
}

export function toMinutes(value: number, unit?: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return Number.NaN;
  }
  const scaled = value * timeUnitToMinutesFactor(unit);
  if (!Number.isFinite(scaled) || Math.abs(scaled) > MAX_SAFE_PROGRESS_VALUE) {
    return Number.NaN;
  }
  return Math.round(scaled);
}

export function fromMinutes(minutes: number, unit?: string): number {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) {
    return 0;
  }
  const factor = timeUnitToMinutesFactor(unit);
  if (factor === 1) return Math.round(minutes);
  return parseFloat((minutes / factor).toFixed(2));
}

