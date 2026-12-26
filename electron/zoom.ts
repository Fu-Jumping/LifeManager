export type ZoomAction = 'zoomIn' | 'zoomOut' | 'reset' | null;

export type ZoomInput = {
  type?: string;
  key?: string;
  code?: string;
  control?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
};

export function getZoomAction(input: ZoomInput): ZoomAction {
  if (input.type && input.type !== 'keyDown') return null;
  if (input.alt) return null;
  const isMod = Boolean(input.control || input.meta);
  if (!isMod) return null;

  const key = input.key ?? '';
  const code = input.code ?? '';

  if (key === '0' || code === 'Digit0' || code === 'Numpad0') return 'reset';

  if (
    key === '+' ||
    key === '=' ||
    code === 'Equal' ||
    code === 'NumpadAdd' ||
    key === 'Add'
  ) {
    return 'zoomIn';
  }

  if (
    key === '-' ||
    key === '_' ||
    code === 'Minus' ||
    code === 'NumpadSubtract' ||
    key === 'Subtract'
  ) {
    return 'zoomOut';
  }

  return null;
}

export const DEFAULT_ZOOM_FACTOR = 1.1;
export const MIN_ZOOM_FACTOR = 0.5;
export const MAX_ZOOM_FACTOR = 2;

export function clampZoomFactor(value: number, min = MIN_ZOOM_FACTOR, max = MAX_ZOOM_FACTOR): number {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM_FACTOR;
  return Math.min(max, Math.max(min, value));
}

export function normalizeZoomFactor(
  value: unknown,
  min = MIN_ZOOM_FACTOR,
  max = MAX_ZOOM_FACTOR,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_ZOOM_FACTOR;
  }
  const clamped = clampZoomFactor(value, min, max);
  return Math.round(clamped * 100) / 100;
}

export function nextZoomFactor(
  current: number,
  action: Exclude<ZoomAction, null>,
  step = 0.1,
  min = MIN_ZOOM_FACTOR,
  max = MAX_ZOOM_FACTOR
): number {
  const cur = clampZoomFactor(current, min, max);
  if (action === 'reset') return DEFAULT_ZOOM_FACTOR;
  const next = action === 'zoomIn' ? cur + step : cur - step;
  const clamped = clampZoomFactor(next, min, max);
  return Math.round(clamped * 100) / 100;
}

