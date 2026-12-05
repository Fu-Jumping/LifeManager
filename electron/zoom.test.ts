import { describe, it, expect } from 'vitest';
import {
  DEFAULT_ZOOM_FACTOR,
  getZoomAction,
  nextZoomFactor,
  normalizeZoomFactor,
} from './zoom';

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

  it('uses 110% (1.1) as default zoom factor and reset target', () => {
    expect(DEFAULT_ZOOM_FACTOR).toBe(1.1);
    expect(nextZoomFactor(1.4, 'reset', 0.1, 0.5, 2)).toBe(1.1);
    expect(normalizeZoomFactor(undefined)).toBe(1.1);
    expect(normalizeZoomFactor(1.234)).toBe(1.23);
    expect(normalizeZoomFactor(0.1)).toBe(0.5);
    expect(normalizeZoomFactor(5)).toBe(2);
  });

  it('clamps zoom between 50% and 200%', () => {
    expect(nextZoomFactor(2, 'zoomIn', 0.1, 0.5, 2)).toBe(2);
    expect(nextZoomFactor(0.5, 'zoomOut', 0.1, 0.5, 2)).toBe(0.5);
  });
});

