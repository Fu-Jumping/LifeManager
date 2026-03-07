export function timeUnitToMinutesFactor(unit?: string): number {
  if (unit === '小时') return 60;
  if (unit === '天') return 60 * 24;
  return 1;
}

export function toMinutes(value: number, unit?: string): number {
  return Math.round(value * timeUnitToMinutesFactor(unit));
}

export function fromMinutes(minutes: number, unit?: string): number {
  const factor = timeUnitToMinutesFactor(unit);
  if (factor === 1) return Math.round(minutes);
  return parseFloat((minutes / factor).toFixed(2));
}

