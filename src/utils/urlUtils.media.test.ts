import { describe, expect, it } from 'vitest';
import {
  isEphemeralBlobUrl,
  isSafeImageSrc,
  localMediaSourceToFilePath,
  MAX_SAFE_DATA_IMAGE_URL_LENGTH,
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

  it('T10-08: resolves relative note image paths within notesRoot and blocks root traversal', () => {
    const winOptions = { baseDir: 'C:\\Notes\\Work\\Sub', rootDir: 'C:\\Notes' };
    expect(localMediaSourceToFilePath('./images/a.png', winOptions)).toBe('C:/Notes/Work/Sub/images/a.png');
    expect(resolveLocalMediaDisplayUrl('./images/a.png', winOptions)).toBe(
      'lifemanager-file://C/Notes/Work/Sub/images/a.png',
    );
    expect(resolveLocalMediaDisplayUrl('pic%201.png?w=200#center', winOptions)).toBe(
      'lifemanager-file://C/Notes/Work/Sub/pic%201.png',
    );
    expect(resolveLocalMediaDisplayUrl('../../shared/diagram.png', winOptions)).toBe(
      'lifemanager-file://C/Notes/shared/diagram.png',
    );

    // Case-insensitive Windows root match
    expect(localMediaSourceToFilePath('sub.png', { baseDir: 'c:\\notes\\daily', rootDir: 'C:\\NOTES' })).toBe(
      'C:/notes/daily/sub.png',
    );

    // Traversal escaping rootDir must be rejected
    expect(localMediaSourceToFilePath('../../../Windows/secret.png', winOptions)).toBeNull();
    expect(resolveLocalMediaDisplayUrl('../../../Windows/secret.png', winOptions)).toBe('../../../Windows/secret.png');
    expect(isSafeImageSrc(resolveLocalMediaDisplayUrl('../../../Windows/secret.png', winOptions))).toBe(false);

    // POSIX relative resolution & traversal guard
    const posixOptions = { baseDir: '/Users/alice/notes/journal', rootDir: '/Users/alice/notes' };
    expect(localMediaSourceToFilePath('./img/photo.webp', posixOptions)).toBe('/Users/alice/notes/journal/img/photo.webp');
    expect(resolveLocalMediaDisplayUrl('./img/photo.webp', posixOptions)).toBe(
      'lifemanager-file:///Users/alice/notes/journal/img/photo.webp',
    );
    expect(localMediaSourceToFilePath('../../etc/passwd', posixOptions)).toBeNull();

    // Non-relative schemes and non-media probes stay untouched
    expect(localMediaSourceToFilePath('javascript:alert(1)', winOptions)).toBeNull();
    expect(localMediaSourceToFilePath('https://example.com/a.png', winOptions)).toBeNull();
    expect(localMediaSourceToFilePath('data:image/png;base64,AAAA', winOptions)).toBeNull();
    expect(localMediaSourceToFilePath('x', winOptions)).toBeNull();

    // AUD-026: requireRootDir rejects relative paths & traversal whenever rootDir is missing
    expect(
      localMediaSourceToFilePath('../../outside.png', {
        baseDir: 'C:\\Notes\\Work\\Sub',
        rootDir: null,
        requireRootDir: true,
      }),
    ).toBeNull();
    expect(
      localMediaSourceToFilePath('./local.png', {
        baseDir: 'C:\\Notes\\Work\\Sub',
        rootDir: '',
        requireRootDir: true,
      }),
    ).toBeNull();
  });

  it('AUD-091 & RC-03: strips \\\\?\\ extended-length prefix for local drive paths while rejecting UNC network paths, null bytes, and >4096-char paths', () => {
    expect(resolveLocalMediaDisplayUrl('\\\\?\\C:\\Users\\sky\\Photos\\shot.png')).toBe(
      'lifemanager-file://C/Users/sky/Photos/shot.png',
    );
    expect(localMediaSourceToFilePath('\\\\?\\C:\\Users\\sky\\Photos\\shot.png')).toBe(
      'C:/Users/sky/Photos/shot.png',
    );
    // RC-03: UNC network paths, remote file:// hosts, null bytes, and >4096-char paths are filtered out up front
    expect(localMediaSourceToFilePath('\\\\?\\UNC\\server\\share\\shot.png')).toBeNull();
    expect(localMediaSourceToFilePath('\\\\server\\share\\shot.png')).toBeNull();
    expect(localMediaSourceToFilePath('//server/share/shot.png')).toBeNull();
    expect(localMediaSourceToFilePath('file://server/share/shot.png')).toBeNull();
    expect(localMediaSourceToFilePath('lifemanager-file://__unc__/server/share/shot.png')).toBeNull();
    expect(localMediaSourceToFilePath(`C:\\Users\\sky\\${'a'.repeat(4100)}.png`)).toBeNull();
    expect(localMediaSourceToFilePath('C:\\Users\\sky\\bad\0name.png')).toBeNull();
    expect(resolveLocalMediaDisplayUrl('\\\\server\\share\\shot.png')).toBe('\\\\server\\share\\shot.png');
  });

  it('LM-087 & LM-092: enforces rootDir boundary on absolute/file URLs when requireRootDir=true and caps oversized data:image URLs', () => {
    expect(
      localMediaSourceToFilePath('C:\\Users\\sky\\Pictures\\secret.png', {
        baseDir: 'C:\\Notes\\Work',
        rootDir: 'C:\\Notes',
        requireRootDir: true,
      }),
    ).toBeNull();
    expect(
      localMediaSourceToFilePath('file:///C:/Users/sky/Pictures/secret.png', {
        baseDir: 'C:\\Notes\\Work',
        rootDir: 'C:\\Notes',
        requireRootDir: true,
      }),
    ).toBeNull();
    expect(
      localMediaSourceToFilePath('C:\\Notes\\assets\\ok.png', {
        baseDir: 'C:\\Notes\\Work',
        rootDir: 'C:\\Notes',
        requireRootDir: true,
      }),
    ).toBe('C:/Notes/assets/ok.png');

    const hugeDataUrl = `data:image/png;base64,${'A'.repeat(MAX_SAFE_DATA_IMAGE_URL_LENGTH)}`;
    expect(isSafeImageSrc(hugeDataUrl)).toBe(false);
  });
});
