import { describe, it, expect } from 'vitest';
import { DEFAULT_ZOOM_FACTOR, getZoomAction, nextZoomFactor } from '../../electron/zoom';

describe('Zoom shortcuts (e2e-like)', () => {
  it('applies a realistic key sequence and resets to 110% default while clamping correctly', () => {
    let zoom = DEFAULT_ZOOM_FACTOR;

    const seq = [
      { type: 'keyDown', control: true, key: '=' },
      { type: 'keyDown', control: true, key: '+' },
      { type: 'keyDown', control: true, code: 'NumpadAdd' },
      { type: 'keyDown', control: true, key: '-' },
      { type: 'keyDown', control: true, key: '0' },
    ] as const;

    for (const input of seq) {
      const action = getZoomAction(input);
      if (!action) continue;
      zoom = nextZoomFactor(zoom, action, 0.1, 0.5, 2);
    }

    expect(zoom).toBe(DEFAULT_ZOOM_FACTOR);

    for (let i = 0; i < 50; i += 1) {
      zoom = nextZoomFactor(zoom, 'zoomOut', 0.1, 0.5, 2);
    }
    expect(zoom).toBe(0.5);

    for (let i = 0; i < 50; i += 1) {
      zoom = nextZoomFactor(zoom, 'zoomIn', 0.1, 0.5, 2);
    }
    expect(zoom).toBe(2);
  });
});

