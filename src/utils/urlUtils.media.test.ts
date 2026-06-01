import { describe, expect, it } from 'vitest';
import {
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from './urlUtils';

describe('local media url helpers', () => {
  it('converts absolute Windows paths into lifemanager-file display urls', () => {
    expect(resolveLocalMediaDisplayUrl('C:\\Users\\sky\\Pictures\\focus bg.png')).toBe(
      'lifemanager-file://C/Users/sky/Pictures/focus%20bg.png',
    );
  });

  it('converts legacy file urls into lifemanager-file display urls', () => {
    expect(resolveLocalMediaDisplayUrl('file:///C:/Users/sky/Music/rain.mp3')).toBe(
      'lifemanager-file://C/Users/sky/Music/rain.mp3',
    );
  });

  it('normalizes legacy lifemanager-file urls before display', () => {
    expect(resolveLocalMediaDisplayUrl('lifemanager-file:///C:/Users/sky/Photos/old.jpg')).toBe(
      'lifemanager-file://C/Users/sky/Photos/old.jpg',
    );
  });

  it('builds thumbnail urls from any supported local media input', () => {
    expect(toLifeManagerThumbnailUrl('file:///C:/Users/sky/Pictures/bg.png', 256)).toBe(
      'lifemanager-file://C/Users/sky/Pictures/bg.png?thumb=1&size=256',
    );
  });

  it('keeps bundled app asset urls out of the local media bridge', () => {
    expect(resolveLocalMediaDisplayUrl('/src/assets/figma-greenhouse/focus/focustimerbackground.png')).toBe(
      '/src/assets/figma-greenhouse/focus/focustimerbackground.png',
    );
    expect(toLifeManagerThumbnailUrl('/assets/focustimerbackground-BGcMHM_E.png', 128)).toBe(
      '/assets/focustimerbackground-BGcMHM_E.png',
    );
  });
});
