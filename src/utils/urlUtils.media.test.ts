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
});
