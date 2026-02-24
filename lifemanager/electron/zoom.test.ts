import { describe, it, expect } from 'vitest';
import { getZoomAction, nextZoomFactor } from './zoom';

describe('electron zoom shortcuts', () => {
  it('detects zoom in for Ctrl+=', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, key: '=' })).toBe('zoomIn');
  });

  it('detects zoom in for Ctrl++', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, key: '+' })).toBe('zoomIn');
  });

  it('detects zoom in for Ctrl+NumpadAdd', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, code: 'NumpadAdd' })).toBe('zoomIn');
  });

  it('detects zoom out for Ctrl+-', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, key: '-' })).toBe('zoomOut');
  });

  it('detects zoom out for Ctrl+NumpadSubtract', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, code: 'NumpadSubtract' })).toBe('zoomOut');
  });

  it('detects reset for Ctrl+0', () => {
    expect(getZoomAction({ type: 'keyDown', control: true, key: '0' })).toBe('reset');
  });

  it('supports macOS metaKey', () => {
    expect(getZoomAction({ type: 'keyDown', meta: true, key: '=' })).toBe('zoomIn');
  });

  it('clamps zoom between 50% and 200%', () => {
    expect(nextZoomFactor(2, 'zoomIn', 0.1, 0.5, 2)).toBe(2);
    expect(nextZoomFactor(0.5, 'zoomOut', 0.1, 0.5, 2)).toBe(0.5);
  });
});

