export type ZoomAction = 'zoomIn' | 'zoomOut' | 'reset' | null;

export type ZoomInput = {
  type?: string;
  key?: string;
  code?: string;
  control?: boolean;
  meta?: boolean;
  shift?: boolean;
};

export function getZoomAction(input: ZoomInput): ZoomAction {
  if (input.type && input.type !== 'keyDown') return null;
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

export function clampZoomFactor(value: number, min = 0.5, max = 2): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(max, Math.max(min, value));
}

export function nextZoomFactor(
  current: number,
  action: Exclude<ZoomAction, null>,
  step = 0.1,
  min = 0.5,
  max = 2
): number {
  const cur = clampZoomFactor(current, min, max);
  if (action === 'reset') return 1;
  const next = action === 'zoomIn' ? cur + step : cur - step;
  const clamped = clampZoomFactor(next, min, max);
  return Math.round(clamped * 100) / 100;
}

