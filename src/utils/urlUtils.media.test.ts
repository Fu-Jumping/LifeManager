import { describe, expect, it } from 'vitest';
import {
  isEphemeralBlobUrl,
  isSafeImageSrc,
  resolveLocalMediaDisplayUrl,
  toLifeManagerThumbnailUrl,
} from './urlUtils';

describe('local media url helpers', () => {
  it('T11-04: rejects ephemeral blob urls in isSafeImageSrc while permitting persistable image sources', () => {
    expect(isEphemeralBlobUrl('blob:https://app.local/123')).toBe(true);
    expect(isEphemeralBlobUrl('  BLOB:null/abc ')).toBe(true);
    expect(isEphemeralBlobUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(false);

    expect(isSafeImageSrc('blob:https://app.local/123')).toBe(false);
    expect(isSafeImageSrc('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
    expect(isSafeImageSrc('lifemanager-file://C/Users/sky/Photos/meal.jpg')).toBe(true);
    expect(isSafeImageSrc('https://example.com/meal.png')).toBe(true);
  });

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
    expect(resolveLocalMediaDisplayUrl('/src/assets/focus/focustimerbackground.png')).toBe(
      '/src/assets/focus/focustimerbackground.png',
    );
    expect(toLifeManagerThumbnailUrl('/assets/focustimerbackground-BGcMHM_E.png', 128)).toBe(
      '/assets/focustimerbackground-BGcMHM_E.png',
    );
  });
});
